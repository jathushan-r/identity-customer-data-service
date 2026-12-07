# Profile Schema

The **profile schema** defines the shape of data that can be stored on a profile for a given organisation. It controls attribute names, types, mutability, and how values are resolved when two profiles are merged.

---

## Schema scopes

Profile attributes are organised into three scopes:

| Scope | Description |
|---|---|
| `identity_attributes` | Attributes sourced from the identity system (e.g. email, phone, name from IS claims) |
| `traits` | Behavioural or preference data managed by the application (e.g. language, segments) |
| `application_data` | Per-application attributes, namespaced by application identifier |

Attribute names must be prefixed with their scope, e.g. `identity_attributes.email`, `traits.preferred_language`, `application_data.score`. A name has at most 255 characters and at most 4 levels below the scope. An `application_data` attribute needs an `application_identifier`.

---

## Attribute fields

| Field | Required | Description |
|---|---|---|
| `attribute_id` | auto | System-generated UUID |
| `attribute_name` | yes | Dot-notation path including scope prefix. Up to 255 characters, with at most 4 levels below the scope (`traits.a.b.c.d`) |
| `display_name` | no | Human-readable label. Up to 50 characters: letters, digits, spaces, `.`, `-`, `_` and `+`. Generated from the attribute name when omitted |
| `value_type` | yes | One of the supported data types (see below) |
| `merge_strategy` | yes | How to resolve the value when two profiles are merged |
| `mutability` | yes on `PUT`, defaults to `readWrite` when you add an attribute | Read/write behaviour (see below) |
| `multi_valued` | no | If `true`, the attribute holds an array of the declared type |
| `canonical_values` | no | The allowed values, each a `value` and a `label`. Use only with `string` attributes. A write with a value outside the list is rejected. |
| `sub_attributes` | no | Child attributes when `value_type` is `complex` |
| `application_identifier` | yes, for `application_data` | The application the attribute is scoped to. An `application_data` attribute without it is rejected with `400 CDS-13002`, and one naming an unknown application with `400 CDS-13005` |

---

## Supported value types

| Type | Description |
|---|---|
| `string` | Plain text |
| `integer` | Whole number between -9007199254740991 and 9007199254740991 (2^53 - 1) |
| `decimal` | Floating-point number |
| `boolean` | `true` / `false` |
| `date` | Calendar date, sent as a string. CDD does not check the format. |
| `date_time` | Date and time, sent as a string. CDD does not check the format. |
| `epoch` | Unix timestamp in milliseconds, sent as a string (for example `"1700000000000"`) |
| `complex` | Nested object — define child fields in `sub_attributes` |

---

## Mutability

Mutability controls whether an attribute value can be changed after it is set.

| Value | Meaning |
|---|---|
| `readWrite` | Can be freely read and updated |
| `readOnly` | System-managed — cannot be updated via the API (e.g. `meta.created_at`). An attribute that you define as `readOnly` cannot be written at all, so it stays empty. |
| `writeOnly` | Behaves like `readWrite`: values are returned on reads. Don't use it to hide a value. |
| `immutable` | Must be set at creation — cannot be changed (e.g. `profile_id`) |
| `writeOnce` | Can be empty initially; once set, cannot be updated (e.g. `user_id`) |

---

## Merge strategies

When two profiles are unified, the merge strategy for each attribute determines which value wins.

| Strategy | Behaviour |
|---|---|
| `overwrite` | The incoming profile's value replaces the existing one. An empty incoming value keeps the existing one |
| `combine` | Multi-valued: the union of both arrays, without duplicates (duplicates are kept in `complex` attributes; multi-valued `date` and `epoch` attributes are not combined, and the incoming value replaces the existing one). Single-valued: two objects are merged field by field; any other value is replaced by the incoming one |

---

## Core schema

The following attributes are built into every profile regardless of the org schema and cannot be modified:

| Attribute | Type | Mutability |
|---|---|---|
| `profile_id` | `string` | `immutable` |
| `user_id` | `string` | `writeOnce` |
| `meta.created_at` | `date_time` | `readOnly` |
| `meta.updated_at` | `date_time` | `readOnly` |
| `meta.location` | `string` | `readOnly` |

---

## Deleting an attribute

Deleting an attribute removes it from the schema at once. Its values on the profiles are removed in the background by an attribute purge, a [background job](background-jobs.md):

- The delete records the purge in the same transaction, as a row of `background_jobs` of type `attribute_purge`.
- The purge covers every organization under the primary organization, because a shared or inherited attribute leaves values in sub organizations too. An organization that defines its own attribute of the same name keeps its values.
- Until the purge is done, reads leave the values out, and a profile filter on the attribute matches no profile. This holds in each organization the purge removes values from: an organization that defines its own attribute of the same name keeps its values, and reads show them. Each node keeps the pending purges in memory, loaded from the job table at start and on every check, so this costs no query on a read. Another node learns of a delete within 30 seconds.
- Until the purge is done, and for 60 seconds after, an attribute of the same name cannot be created, or another attribute renamed to it: the request fails with `409 CDS-13007`. The new attribute would otherwise take up the old values, or be hidden by a node that has not yet seen the purge end.

An identity attribute that the identity server stops reporting is deleted and purged the same way. If the identity server reports it again before the purge is done, the purge is cancelled and the values stay, since the identity server owns them. The purge stops at the next profile: no profile loses a value once the cancel is stored. Each cancel locks the purge and reads it again before it changes it, so two syncs that cancel different attributes at once both take effect.

Removing a sub-attribute from the `sub_attributes` of its object attribute records no purge. Its values stay on the profiles, and reads show them, until the sub-attribute itself is deleted. A merge leaves them out of the merged profile, as it does the values of every attribute the schema no longer defines.

### Writes to a profile that holds values the schema no longer allows

A profile can hold values that the schema no longer allows: values of a deleted attribute until its purge is done, and values of a sub-attribute removed from its object attribute, of an attribute whose value type was changed, or of one whose canonical values were narrowed. A profile update keeps these values, and does not check a value that it leaves as stored, so they do not block a write to the rest of the profile:

- A value is left as stored when the write sends the same value for the attribute, or for the sub-attribute in the same object. A `PATCH` merges the stored profile into the request, so it sends every value it does not change.
- A new or changed value is checked against the current schema, and refused if the schema does not allow it.
- A read-only sub-attribute is skipped only when the whole object that holds it is unchanged. A write that changes another value of the object and keeps the read-only value is refused.
- In a multi-valued object attribute, each item is compared with the stored item at the same position. A write that removes or reorders items, and so sends a stored value at a new position, is checked as if the value were new.

### How a purge runs

The [background job runner](background-jobs.md#the-runner) starts the purge, holds its lease, stores its progress and retries it after a failure. The purge itself:

- reads the profiles of each organization in batches of 500 in profile ID order, merged profiles included, and stores the last profile it finished after each batch;
- rewrites only the rows that hold a value, each in a transaction of its own under the same lock a profile write takes, and keeps the profile's update time;
- deletes the blocking keys that identity resolution keeps for the attribute in each organization, which hold the values too; the unification rules on the attribute went with it;
- reads the attributes of its job again in each of those transactions, so that a cancel stops it at the next profile;
- pauses 50 ms between batches, so that it never crowds out other work;
- logs at `INFO` when it starts, every 100,000 profiles, and the number of profiles it changed.

On PostgreSQL, a purge reads about 500 profiles every 160 ms, pause included: about 11 minutes for 2,000,000 profiles, growing linearly.

---

## Schema synchronisation with IS

When a claim is added, updated, or deleted in Identity Server, CDD receives a schema sync event and reconciles its local schema accordingly. This keeps `identity_attributes` in CDD aligned with IS claim dialects. They cannot be created or updated through the profile schema API: a `POST` or `PUT` on the `identity_attributes` scope is rejected with `400 CDS-13006`.

See [guides/schema-sync.md](../guides/schema-sync.md) for the full sync flow.

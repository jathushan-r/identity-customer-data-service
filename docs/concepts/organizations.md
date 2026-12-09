# Organizations (B2B)

CDD follows the organization tree of the Identity Server. Every organization —
the primary organization and each sub-organization below it — has its **own
profiles**, and a profile never crosses from one organization to another. What
an organization can pass down is its *configuration*: the profile schema
attributes and unification rules it chooses to share with the organizations
below it.

---

## Switching it on

Organization support is on in the shipped `repository/conf/deployment.yaml`.
A `deployment.yaml` without the key keeps it off. The switch is:

```yaml
organization_management:
  enabled: true
```

The organization tables are part of every database script in
`repository/dbscripts/` and of the inbuilt database, so a new database needs
nothing else.

---

## The organization tree

CDD keeps its own copy of the tree, built from the Identity Server:

| How | What it does |
|---|---|
| `POST /organizations/sync` | Copies the whole tree. Only the primary organization can start it; it runs in the background, and a second request while it runs gets a 409 |
| `GET /organizations/sync-status` | `NOT_SYNCED`, `SYNCING`, `SYNCED` or `FAILED`, with when the last sync started and finished |
| `POST /organizations/event-sync` | The Identity Server reports `ORG_CREATED`, `ORG_UPDATED` and `ORG_DELETED` as they happen. Events that arrive before the first sync are ignored. CDD serves this endpoint only on the sync port |

Run the first sync once, after enabling CDD for the primary organization. The
events keep the tree current from then on. The access policy is refused until
the tree has been synced, and a sharing policy can only name organizations CDD
already knows.

---

## Which sub-organizations use CDD

A primary organization is enabled from the Identity Server, like any
organization. Its sub-organizations are not enabled one by one: the primary
organization holds **one organization access policy** that selects which of
them can use CDD.

```
POST /organizations/access-policies
```

```json
{
  "child_orgs": {
    "mode": "selected",
    "orgs": [
      { "org_id": "9b2e4c71-5d8a-4f3e-a6b0-2c7d1e8f4a95", "reach": "subtree" }
    ]
  }
}
```

A sub-organization can use CDD when its primary organization has CDD enabled
**and** the access policy reaches it. Change the selection with `PUT` on the
policy; a second `POST` is refused with a 409 (`CDS-17008`). `PUT` cannot change
`child_orgs.mode`: to switch between `selected` and `all`, `DELETE` the policy
and `POST` a new one. Sub-organizations lose access between the two calls.

`child_orgs` is the same shape everywhere in CDD — access policies and sharing
policies alike:

| `mode` | `orgs` | Reaches |
|---|---|---|
| `all` | must be empty | Every organization below, including ones created later |
| `selected` | one or more entries | The organizations listed, each by its `reach` |

| `reach` | Reaches |
|---|---|
| `org` | That organization only |
| `subtree` | That organization and everything below it, including organizations created later |

Each organization listed must be an active, **direct** child of the
organization that owns the policy, and may appear once. To reach deeper,
use `subtree`.

---

## Identity attributes

With the Identity Server, a sub-organization uses its primary organization's
identity attributes. They appear in its schema with the origin `INHERITED` and
are read-only there: the primary organization keeps them
aligned with the Identity Server (see [Schema Sync](../guides/schema-sync.md)).

---

## Sharing schema attributes and unification rules

The primary organization shares its schema attributes and unification rules
with the organizations below it, so a customer-facing schema or a matching
policy is defined once rather than in every sub-organization.

| Resource | Endpoint |
|---|---|
| A trait or application data attribute | `POST /profile-schema/{scope}/{attrID}/sharing-policies` |
| A unification rule | `POST /unification-rules/{ruleId}/sharing-policies` |

Both take the `child_orgs` body above. The rules:

- **Only the primary organization shares.** A sub-organization cannot create
  or change schema attributes, unification rules, consent categories or
  settings, and cannot share anything: such a call is refused with a 403.
  Everything it works with beyond its own profiles comes from the primary
  organization.
- **Identity attributes are not shared** — they come from the Identity Server.
- **A complex attribute is shared as one unit.** Its sub-attributes follow the
  parent's policy and cannot be shared alone.
- **One policy per resource.** Change it with `PUT`, stop sharing with
  `DELETE`; a second `POST` is refused with a 409.
- **The access policy comes first.** A sub-organization sees a shared
  attribute or rule only while the organization access policy reaches it.

### In the organizations that receive it

A shared attribute or rule shows up in the receiving organization's schema or
rule list with the origin `SHARED`, and identity attributes with the origin
`INHERITED`. Both are read-only there; only the primary organization can change
them.

- **A shared rule needs its attribute.** A shared rule is not active in the
  receiving organization until that organization can see its attribute: an
  identity attribute, which it inherits, or a trait or application data
  attribute shared with it. Until then the rule does not run, does not appear
  in the receiving organization's rule list, and a `GET` of it returns 404.
  Once the attribute is shared, the rule appears with the origin `SHARED`.
- **Shared rules keep their order.** In a receiving organization they are
  evaluated in the priority order the primary organization gave them.

Sharing passes on definitions only. Profiles are unified within one
organization: a profile in one sub-organization is never matched against, or
merged with, a profile in another.

---

## What a sub-organization cannot change

A sub-organization is read-only for the configuration of its primary
organization. A request to change the profile schema, the unification rules,
the consent categories, the sharing policies or the configuration of a
sub-organization is rejected. Make the
change in the primary organization. Profiles are the exception: a
sub-organization reads and writes its own profiles.

### Consent in a sub-organization

A sub-organization has no consent categories of its own, and it cannot create
any. For [consent filtering](consent.md#consent-scoped-profile-fetch), the
mandatory `Identity Data` category is the one of the organization that holds
the identity attributes, which is the primary organization with the Identity
Server. A `consentCategoryId` that the sub-organization does not define is
ignored, so a caller that is not in `system_applications` gets the identity
attributes of the profile.

---

## Settings a sub-organization follows

A sub-organization uses its primary organization's identity resolution
settings — `auto_merge_enabled`, `auto_merge_threshold`,
`manual_review_threshold` and `deterministic_match_decisive` — and its
temporary-profile retention settings. Its requests are also checked against
the primary organization's allowed CORS origins. Change them in the primary
organization.

---

## Calling CDD for a sub-organization

A sub-organization's API sits under its primary organization's path:

```
https://<cdd-host>/t/<primary-org-handle>/o/<sub-org-id>/cds/api/v1/...
```

with a token issued for that sub-organization. A token works only under the
path of the organization it was issued for: a primary-organization token under
a sub-organization path, or the reverse, gets a 401 (`CDS-10002`).
Sub-organization tokens carry
the `internal_org_cds_*` scopes rather than `internal_cds_*`; the mapping is in
the `scopes` section of `deployment.yaml`.

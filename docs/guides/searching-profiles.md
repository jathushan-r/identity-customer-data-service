# Searching Profiles

`GET /profiles` lists an organization's profiles. Narrow the list with an
exact `filter`, a tolerant `fuzzyFilter`, or both.

| Parameter | Finds |
|---|---|
| `filter` | Profiles whose values satisfy a condition exactly |
| `fuzzyFilter` | Profiles whose values are *similar* to the ones given — a misspelt name, an email address or phone number written differently — each with a match score |
| both | Profiles similar on the `fuzzyFilter` values **and** exactly satisfying every `filter` condition |

Every search needs the `profile:view` operation, which the access token
carries as this scope:

| Call | Operation | Scope (root organization) | Scope (sub organization) |
|---|---|---|---|
| `GET /profiles` | `profile:view` | `internal_cds_profile_view` | `internal_org_cds_profile_view` |

The Identity Server lists the scope under the API resource "Customer Data
Service profile management API". The mapping of every operation to its scopes
is in the `required_scopes` section of `deployment.yaml`.

---

## Exact search

A condition is written `<attribute> <operator> <value>`:

```
GET /profiles?filter=traits.city eq Colombo
GET /profiles?filter=identity_attributes.emailaddress sw jane
```

`<attribute>` is the name of an attribute in the organization's profile schema.
With the Identity Server, the identity attributes are named after its local
claims: `http://wso2.org/claims/emailaddress` is
`identity_attributes.emailaddress`, `http://wso2.org/claims/givenname` is
`identity_attributes.givenname`. `GET /profile-schema/identity_attributes`
lists them. A name the schema does not have matches no profile: the request
does not fail, it returns an empty page.

| Operator | Meaning |
|---|---|
| `eq` | equals |
| `co` | contains |
| `sw` | starts with |

Any other operator, such as `ne`, is a 400 (`CDS-11010`). On SQLite and
PostgreSQL, `eq` is case-sensitive while `co` and `sw` ignore case; on MySQL,
SQL Server and Oracle it depends on the database collation.

Repeat `filter`, or join conditions with ` and `, to require several at once.

With `fuzzyFilter` (see below), `filter` also accepts `ew` (ends with), and an
unsupported operator is ignored rather than rejected.

You can also filter on `user_id` and `profile_id`, for example `user_id sw jane`.

Results come newest first, a page at a time: `page_size` (default 5, at most 200; a larger value is treated as 200, and `0` returns an empty page), and
`next_cursor` / `previous_cursor` in the response to move between pages.

---

## Fuzzy search

```
GET /profiles?fuzzyFilter=traits.name eq Jonathan Smith
```

finds `Jonathon Smyth` as well as `Jonathan Smith`. Each profile comes back
with a `match_score` between 0 and 1 and a `score_breakdown` of what each rule
scored, highest score first:

```json
{
  "pagination": { "count": 2, "page_size": 5 },
  "profiles": [
    {
      "profile_id": "e8bf7337-4049-4d92-9545-711894ab2af3",
      "meta": { "...": "..." },
      "match_score": 1.0,
      "score_breakdown": { "traits.name": 1.0 }
    },
    {
      "profile_id": "40497337-e8bf-4d92-9545-711894ab2af3",
      "meta": { "...": "..." },
      "match_score": 0.9429,
      "score_breakdown": { "traits.name": 0.9429 }
    }
  ]
}
```

Fuzzy search uses the same engine as profile unification, so it is set up the
same way:

1. **Check that tolerant matching is on for the server**, in
   `repository/conf/deployment.yaml`. The shipped configuration turns it on;
   a configuration without the key keeps it off. While it is
   off, `fuzzyFilter` returns exact matches only.

   ```yaml
   identity_resolution:
     fuzzy_matching_enabled: true
   ```

2. **Have a unification rule for each attribute you search on**, with the
   `unification_method` `fuzzy`. An attribute no active rule names is not
   searched. A `deterministic` rule finds only values that are equal once its
   `attribute_type` normalizes them (case of a unique identifier, formatting of
   a phone number), not similar ones. The rule's `attribute_type` — `NAME`, `EMAIL`, `PHONE`, `LOCATION`,
   `FUZZY_STRING` — decides how two values are compared. See
   [Unification Rules](../concepts/unification-rules.md) and
   [how values are compared](../concepts/how-unification-works.md#comparing-two-values).

`threshold` sets the lowest score returned. Leave it out, or send `0` or less, and the organization's
`manual_review_threshold` (0.75 unless changed) is used. A value above `1` is treated as `1`, and a value that is not a number returns a `400`.

The operator in a `fuzzyFilter` condition is ignored: only the value is compared, as with `eq`. A fuzzy search returns at most `page_size` profiles and ignores `cursor`.

`fuzzyFilter` always compares with `eq` and searches `identity_attributes` and
`traits` only; a condition on `application_data` is ignored without an error.
A fuzzy search returns one page of the best matches, `page_size` long, with no
cursors: raise `page_size` to see more.

A search only reports. It never merges profiles and never raises a review
task, whatever the scores.

---

## Choosing what comes back

Each listed profile carries only `profile_id`, `user_id`, `meta` and
`merged_from` unless you ask for more with `attributes`:

```
GET /profiles?filter=traits.city eq Colombo&attributes=traits.city,identity_attributes
```

A name with a dot selects one attribute; a scope alone (`identity_attributes`,
`traits`, `application_data`) selects all of it.

A search returns what the caller may read, as fetching one profile does. An
application listed in the organization's `system_applications` gets full
profiles. Any other caller gets, for each profile, only its own application
data and the attributes that profile has consented to share. Pass
`consentCategoryId` as on a single fetch. A condition only selects a profile by
a value the caller could read on it. For a `filter` search this is applied before
paging, so pages and cursors hold only profiles the caller may read. A
`fuzzyFilter` search, which has no cursors, can return fewer profiles than
`page_size`. See [Consent](../concepts/consent.md#profile-listing) and
[Profiles](../concepts/profiles.md#application-data).

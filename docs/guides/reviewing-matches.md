# Reviewing Matches

Profile unification merges two profiles on its own only when the evidence is
clear. A pair that is likely, but not certainly, the same customer is held
back as a **review task** for an administrator to approve or reject. This is
the human in the loop: CDD proposes, a person decides.

How a pair ends up in review is in
[How Unification Works](../concepts/how-unification-works.md#why-a-pair-is-in-review).
This guide is about working the queue.

---

## Scopes

The calls in this guide need these operations, which the access token carries
as these scopes:

| Call | Operation | Scope (root organization) | Scope (sub organization) |
|---|---|---|---|
| `GET /config` | `admin_config:view` | `internal_cds_admin_config_view` | `internal_org_cds_admin_config_view` |
| `PATCH /config` | `admin_config:update` | `internal_cds_admin_config_update` | — (a sub organization uses its primary organization's settings) |
| `GET /identity-resolution/review-tasks` | `identity_resolution:view` | `internal_cds_identity_resolution_view` | `internal_org_cds_identity_resolution_view` |
| `POST /identity-resolution/review-tasks/{taskId}/resolve` | `identity_resolution:update` | `internal_cds_identity_resolution_update` | `internal_org_cds_identity_resolution_update` |

The Identity Server lists them under the API resources "Customer Data Service
config management API" and "Customer Data Service identity resolution API".
The mapping of every operation to its scopes is in the `required_scopes`
section of `deployment.yaml`.

---

## Deciding what reaches the queue

Four settings of the organization, read and changed with `GET` and
`PATCH /config` (scopes `admin_config:view` / `admin_config:update`), decide
what merges, what waits and what is left alone:

| Setting | Default | Meaning |
|---|---|---|
| `auto_merge_enabled` | on | Whether a pair that scores high enough merges on its own. Off, every such pair becomes a review task |
| `auto_merge_threshold` | 1.0 | The score at or above which a pair merges automatically |
| `manual_review_threshold` | 0.75 | The score at or above which a pair becomes a review task; below it, nothing happens |
| `deterministic_match_decisive` | on | An exact (deterministic) rule that agrees merges the pair straight away, whatever its priority, and the other rules are not consulted. Off, the other rules can send such a pair to review instead. See [Unification Rules](../concepts/unification-rules.md#letting-other-rules-object-deterministic_match_decisive) |

`GET /config` returns `0` for a threshold that was never set, and `0` means the
default applies; sending `0` sets a threshold back to its default.

Even above `auto_merge_threshold`, a pair is held for review when the evidence
conflicts — two values that must agree and do not, most other rules
disagreeing, or a single weak or common value carrying the match. With
`auto_merge_enabled` off, every match is reviewed by a person.

A sub-organization uses its primary organization's settings.

Changing these settings, or a rule, can turn a pair that went to review into
an automatic merge:

- `manual_review_threshold` is also the score a rule must reach to count as
  agreeing. Raise it, and a rule that agreed before may stop agreeing; the next
  agreeing rule in priority order then sets the score, which can be higher. For
  example, a fuzzy name rule scoring 0.80 stops agreeing when the threshold
  moves from 0.75 to 0.85, and a lower-priority email rule scoring 1.00 then
  decides.
- With `deterministic_match_decisive` on, switching a rule from `fuzzy` to
  `deterministic` lets it merge the pair outright, so a pair held back by a
  different date of birth merges.

Resolve pending tasks before turning `auto_merge_enabled` back on. When a
profile in a pending task merges with another profile, the task is cancelled
and the pair is evaluated again with the current settings, so with automatic
merging on it can merge without review.

---

## Listing the queue

```
GET /identity-resolution/review-tasks
GET /identity-resolution/review-tasks?profile_id=<profile ID>
```

With `profile_id`, only the tasks raised when that profile was evaluated are listed — the
profile is their `incoming_profile_id` — highest score first. Without it, the newest come first.

Scope `identity_resolution:view`. Only pending tasks are listed, `page_size`
at a time (default 5, at most 200). Each task names the two profiles —
`incoming_profile_id` and `candidate_profile_id` — and carries:

- `score_breakdown`: what each rule scored for the pair.
- `explanation.rules`: every active rule, its score and its verdict (`AGREE`,
  `INCONCLUSIVE`, `DISAGREE` or `UNKNOWN`).
- `explanation.reasons`: why the pair was held, as codes such as
  `CONFLICTING_EVIDENCE`, `DISCRIMINATING_MISMATCH` or `AUTO_MERGE_DISABLED`.
  The [full list](../concepts/how-unification-works.md#why-a-pair-is-in-review)
  says what each means.

Fetch the two profiles with `GET /profiles/{profileId}` to compare them side by
side.

---

## Approving or rejecting

```
POST /identity-resolution/review-tasks/{taskId}/resolve
```

```json
{ "decision": "APPROVED", "notes": "Same customer, new email address" }
```

Scope `identity_resolution:update`. `decision` is `APPROVED` or `REJECTED`
(anything else is a 400); `notes` is optional and kept on the task with who
resolved it and when. An unknown task ID is a 404 (`CDS-17002`), and so is a
task one of whose profiles no longer exists.

| Decision | What happens |
|---|---|
| `APPROVED` | The two profiles are merged, as an automatic merge would have. The merge records the rule that drove it, so the profile shows why it was combined |
| `REJECTED` | The profiles stay apart, and CDD remembers that they are different people |

Resolving a task that is already resolved is a 409. When two administrators
resolve the same task at once, one decision is applied and the other gets the
409. Approving a pair whose two profiles belong to different users is a 409 as
well: two permanent profiles with different user IDs are never merged.

A merge cancels the tasks of its profiles (see
[Tasks that resolve themselves](#tasks-that-resolve-themselves)), so a task
whose profile was merged is normally no longer pending. If it still is — it was
raised by an earlier version, or it was resolved while the merge ran — approving
or rejecting it is a 409 as well. The task is marked `CANCELLED` rather than
applied to the merged result, and both profiles are evaluated again.

### Rejected pairs stay rejected

A rejection is a statement about identity, so the pair does not come back
because something unrelated on either profile changed. It returns to the queue
only when the evidence is genuinely stronger than what the administrator
rejected — a clearly higher similarity, or a rule agreeing that did not agree
before — and the task then carries the reason `REJECTION_RECONSIDERED`. Such a
pair is always reviewed, never merged automatically. See
[Rejections](../concepts/unification-rules.md#rejections).

### Tasks that resolve themselves

When two profiles merge — automatically or by approving another task — the
pending tasks that name either of them are marked `CANCELLED`, in the same
transaction as the merge. Each was raised on the data of a profile before the
merge changed it. The profiles on both sides of those tasks are then evaluated
again against the merged result, and a new task is raised if the match still
needs a person. Nobody has to approve a task to find out it is out of date.

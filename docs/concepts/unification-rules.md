# Unification Rules

**Unification rules** tell CDD when two separate profiles should be recognised as the same person and merged. Each rule specifies a profile attribute to match on — if two profiles share the same value for that attribute, they are candidates for merging.

---

## Defaults

- A rule created without `attribute_type` or `unification_method` is `PRIMITIVE_EXACT` + `deterministic`: it matches on exact equality. A `fuzzy` rule without `attribute_type` is rejected with a `400`, since the type selects how two values are compared.
- `PRIMITIVE_EXACT` carries `match_strength: HIGH`, so a single rule matching exactly merges on its own, at any priority, however many other rules are configured.
- An unset strength is derived from `attribute_type` on every read, so changing a rule's `attribute_type` re-derives it rather than leaving the old type's value behind.
- Automatic merging (`auto_merge_enabled`) is on unless an organisation turns it off.
- A deterministic match is **decisive** unless the organisation turns that off through the `deterministic_match_decisive` admin setting, described next.

## Letting other rules object: `deterministic_match_decisive`

Every rule is evaluated for every candidate pair, so the engine knows when the *other* rules disagree with a match. What it does with that knowledge is an organisation's choice.

**`deterministic_match_decisive: true` — the default.** A pair agreeing on any deterministic rule merges immediately. The other rules are not consulted. Fuzzy rules are unaffected either way: a fuzzy agreement always has to survive the objections below.

**`deterministic_match_decisive: false`.** A deterministic match becomes the primary signal but the other applicable rules may object. When most of them actively disagree, the merge is not performed automatically — a review task is raised and a person decides.

With two deterministic rules on `email` (priority 1) and `phone` (priority 2):

| Both profiles hold | decisive (default) | open to objection |
|---|---|---|
| Same email, same phone | merged | merged |
| Same email, **different phone** | merged | **review task** |
| Same email, no phone on one side | merged | merged |
| Different email, **same phone** | merged | **review task** |
| No email on one side, same phone | merged | merged |
| Different email, different phone | no action | no action |

A *missing* value is not a disagreement, so it never blocks in either mode — only two present values that differ do. Two profiles sharing an email but holding different phone numbers is the shared household address case, which is why the open mode asks.

Note that with exactly two rules a single disagreement is already a majority, so a two-rule organisation in the open mode is the most conservative configuration there is. Adding a third rule can make merges *more* likely, not less.

Objections only ever downgrade an automatic merge to a review task. Nothing merges in the open mode that would not have merged in the decisive one, and nothing that merged becomes "no action" — the decision moves from automatic to human, never away.

**A disagreement on a `DATE` or `UNIQUE_ID` attribute vetoes an automatic merge** in the open mode, whatever else agrees. This cannot affect an organisation that has never typed its attributes, because both types have to be declared. It begins to apply as an operator gives attributes their real types, which is the point at which the extra caution is wanted.

---

## Rule structure

| Field | Description |
|---|---|
| `rule_id` | System-generated UUID |
| `rule_name` | Human-readable name (also used as the `reason` recorded on a merge) |
| `property_name` | The attribute name to match on (e.g. `identity_attributes.emailaddress`) |
| `priority` | Lower number = evaluated first. Rules are sorted ascending by priority. |
| `is_active` | Only active rules are evaluated during unification |
| `attribute_type` | What kind of value the attribute holds, which decides how it is compared and indexed |
| `unification_method` | `deterministic` (exact) or `fuzzy` (tolerates variation). Rules of both kinds are evaluated side by side. |
| `match_strength` | How much an agreement on this attribute supports a merge. Derived from `attribute_type` unless overridden |
| `mismatch_strength` | How much a disagreement opposes one. Derived from `attribute_type` unless overridden |
| `origin` | On lists: `OWNED` for the organisation's own rules, `SHARED` for rules a parent organisation shares |

A rule has these constraints:

- Each rule matches on a different attribute. A second rule on the same `property_name` is rejected with `409 CDS-12003`.
- Each rule has its own priority. A priority another rule already uses is rejected with `400 CDS-12004`.
- A rule cannot match on `user_id`, an `application_data` attribute, or a `complex` attribute (use one of its sub-attributes instead): each is rejected with a `400`.
- `rule_name` and `property_name` cannot change after the rule is created. A `PATCH` that sends either is rejected with a `400`; only `priority`, `is_active`, `attribute_type` and `unification_method` can change. The name is recorded as the reason on merges, which a rename would leave naming no rule.
- A sub organisation cannot create or change rules; it runs the rules its primary organisation shares. See [Organizations](organizations.md#sharing-schema-attributes-and-unification-rules).

---

## How the evidence strengths are set

The engine derives both from `attribute_type`. There is nothing to choose: the table below is the whole of it, and an operator configures a rule's strengths by giving the attribute its real type.

The two are kept separate because agreement and disagreement on the same attribute rarely carry equal weight:

- Two profiles sharing an **email address** are almost certainly the same person, but two *different* addresses say very little — most people have several.
- Two profiles sharing a **date of birth** says little, since birthdays collide constantly, yet two *different* dates is close to proof they are different people.

| Value | On a match | On a mismatch |
|---|---|---|
| `HIGH` | Can merge two profiles on its own | Two differing values block an automatic merge outright |
| `MEDIUM` | Real evidence, but another attribute must also agree | Counts against the match without blocking it |
| `LOW` | Close to coincidence on its own | Says little; people legitimately have several |

Overriding a derived strength per rule is gated on `identity_resolution.allow_evidence_strength_override` in `deployment.yaml`, which is **off by default and is not a setting operators are asked to reach for**. The strengths decide whether an attribute can merge two profiles on its own and whether a difference in it blocks a merge outright, so getting one wrong silently changes who gets merged; the derived values are the supported contract and the Console offers no way to change them. The setting exists so the capability can be opened deliberately once there is a way to preview the effect on existing profiles, not as a tuning knob to be turned today.

While it is off, sending either field is rejected rather than quietly ignored — a caller that believes it set a strength and is overruled would misread every merge decision that followed.

> **Disclaimer — this setting's scope is provisional.** It currently sits at deployment
> level because it gates an API surface rather than matching behaviour: whether a field is
> writable is a property of the build being run. Every other setting that shapes who gets
> merged — `auto_merge_enabled`, `deterministic_match_decisive` and both thresholds — is per
> organisation in the admin config, so this may move there once there is a way for an operator to preview what a
> strength change would do to their existing profiles. Treat its location as unsettled and
> avoid building tooling that assumes it is server-wide.

`PRIMITIVE_EXACT` is what a rule created without an `attribute_type` resolves to, and its `match_strength` is `HIGH` on purpose: an exact match on such a rule merges the two profiles outright. An operator who wants a weaker reading gives the attribute its real type.

| Attribute type | `match_strength` | `mismatch_strength` |
|---|---|---|
| `UNIQUE_ID` | HIGH | HIGH |
| `EMAIL` | HIGH | LOW |
| `PHONE` | HIGH | LOW |
| `DATE` | LOW | HIGH |
| `NAME` | LOW | MEDIUM |
| `LOCATION` | LOW | LOW |
| `FUZZY_STRING` | MEDIUM | LOW |
| `PRIMITIVE_EXACT` | HIGH | MEDIUM |

Neither strength is part of the API on a server with the override off, in either direction: sending one is rejected, and the rule API returns none. Review tasks still show the strength each rule was scored with, in `explanation.rules`. A field no caller can set is not worth describing, and the value there is a pure function of `attribute_type` — which the response already carries — so returning it would make this table part of the API contract and turn a retune of the scoring weights into a breaking change.

Where the override is on, a response carries a strength only where an operator really set one. An absent field means the rule inherits from its `attribute_type`, which is what the row holds: reporting the derived value instead would leave an editor unable to tell a deliberate choice from an inherited one, and would freeze a rule copied through `GET`-then-`POST` against any later change to the table.

---

## How rules are evaluated

A profile write is enqueued for unification when any of the following is true. An update that changed nothing a rule matches on is skipped, because it would reach the conclusion the previous write already reached:

- a value some active rule matches on changed
- the profile's `userId` changed
- an active rule is newer than the profile's last write (see below)

The worker then:

1. Merges immediately if another master profile shares the same `userId` — a system invariant that needs no rule
2. Regenerates the profile's blocking keys from the active rules, replacing its previous set
3. Asks the index which other profiles share a key, capped per key group
4. Scores each of those candidates against the **whole** rule set
5. Routes the result by the org's thresholds: merge, raise a review task, or do nothing

Every rule is evaluated against every candidate — a rule does not "fire" on its own. One rule then speaks for the result and the others may only object; see [how-unification-works.md](how-unification-works.md) for that algorithm.

---

## When a rule starts applying

A rule does not only affect profiles written after it. There are three paths by which an existing profile comes under a new rule, and they exist because no single one is sufficient:

| Path | Covers | Limitation |
|---|---|---|
| The profile's next write | Any profile that is written again | Not immediate; never happens for a dormant profile |
| A write while the rule is newer than the profile | An unrelated edit still brings the profile in | Still needs the profile to be written |
| The backfill on activation | Every existing profile, immediately | Runs in the background, as a [background job](background-jobs.md) |

The backfill is the only one that is both immediate and complete, which is why activating a rule triggers it. The other two are what make the index self-healing for anything it missed.

Each change of a rule records a `blocking_index_reconcile` job for the organization, and for the sub organizations that the rule reaches when it is shared. The job matches the index to the rules that run: it indexes a rule that has no keys, removes the keys of a rule that no longer runs, and indexes again a rule whose keys changed shape. A restart does not lose it: any node resumes it from its progress, and a backfill that stopped part of the way through is done again. A database without the job table runs the same reconcile in the background of the node that took the request, and a restart there loses it.

---

## Rejections

Rejecting a review task records that an administrator decided two profiles are **different people**, along with the similarity and per-rule breakdown they decided against.

That evidence is what makes the decision durable. A rejection is a statement about identity, not about the data at the time — two different people do not become the same person because one of them changed a phone number — so an attribute changing is not by itself a reason to ask again. Clearing rejections on data change turns the review queue into a treadmill: the same pair returns whenever anything unrelated moves, and the administrator dismisses it repeatedly.

A rejected pair is put back in front of an administrator only when the new evaluation is genuinely stronger than the one they saw:

| Reopens the pair | Leaves the rejection standing |
|---|---|
| The similarity exceeds the rejected similarity by `RejectionReconsiderMargin` (0.05) | The similarity is the same, lower, or drifts up slightly |
| A rule agrees now that did not agree then — including an attribute that was not comparable before | A new attribute appears but does not agree |

The second row of the left column matters because of how scoring works: the waterfall takes its score from the first rule that agrees, so a *lower-priority* rule newly agreeing adds real corroboration without moving the number at all. It is also the only way back for a pair rejected at a similarity of 1.0, which cannot rise further.

A reopened pair always becomes a review task, with the reason `REJECTION_RECONSIDERED`. It is never merged automatically, even when it now reaches `auto_merge_threshold`.

Rejections follow their profiles through merges. A rejection stays on the two profiles the administrator compared, and each side is read as the master it belongs to now, whichever profile of a merge survived as the master. A master is therefore checked against the rejections of all its child profiles. When several rejections name the same pair of masters, the strongest similarity and each rule's strongest score count, so only evidence stronger than all of them reopens the pair. A rejection between two profiles that were later merged no longer applies.

Deleting a child profile whose master stays moves its rejections onto the master. Deleting a master, together with its child profiles, removes their rejections.

---

## System merge reason

In addition to user-defined rules there is one built-in merge trigger:

| Reason | Trigger |
|---|---|
| `system:user_id_match` | Two profiles share the same `userId` — merged automatically without any rule |

Every other merge records the **name of the rule that drove it**, whether it merged automatically or an administrator approved it from the review queue. That is the rule the scorer held accountable: an exactly matching `UNIQUE_ID` that is the primary signal, then, while `deterministic_match_decisive` is on, a deterministic rule that agrees, then the highest-priority rule whose score reached the agreement bar. A profile alone therefore answers "why were these combined?" without joining to the review task. When no rule reaches the bar, the reason is `auto_merge` or, for an approved review task, `review_merge`.

This reason appears in `merged_from[].reason` on the master profile after the merge.

---

## Priority guidance

Priority is a **gate**, not a weight. Rules are walked in priority order and the first one that agrees sets the match score outright; lower-priority rules corroborate it but cannot raise it. Ordering therefore decides which rule is held accountable for a merge, which is what an operator sees when asking why two profiles were combined.

- Assign lower priority numbers to high-confidence identifiers (e.g. `identity_attributes.emailaddress` at priority 1)
- Assign higher priority numbers to weaker signals (e.g. `traits.city` at priority 10)
- Leave gaps between priorities (e.g. 10, 20, 30) so new rules can be inserted without reordering
- Priorities must be unique within an organisation; a duplicate is rejected with `400 CDS-12004`

A lone agreement on a rule that is neither the top-priority one nor marked strong evidence cannot auto-merge on its own — it is capped to a review task.

---

## Enabling and disabling rules

Setting `is_active: false` excludes a rule from evaluation without deleting it, and removes that attribute's blocking keys for the organisation — the index shrinks rather than carrying entries nothing reads. Re-activating it starts the backfill again.

Changing `attribute_type` **or** `unification_method` on an active rule does both: the old keys are removed and rebuilt, because each of those changes the shape of the keys the rule writes. The method matters as much as the type — a rule switched from `deterministic` to `fuzzy` has only its exact key in the index, so without a rebuild it keeps behaving exactly like a deterministic rule for every existing profile while appearing to be fuzzy.

Changing a rule's priority needs no rebuild; it does not affect the keys. A rule's name and attribute cannot be changed.

Existing merges already recorded are not reversed when a rule is deactivated or deleted.

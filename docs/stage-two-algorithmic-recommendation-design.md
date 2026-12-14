# CHOCOLATE Stage Two: Algorithmic Recommendation Engine

## Assignment 1 — Architecture audit and design

**Status:** design proposal only. No application source, Prisma schema, migrations, production data, deployment, or Git state were changed for this document.

### Reading this document

- **Existing** describes behavior verified in the current repository.
- **Proposed** describes Stage Two behavior for review; it is not implemented.
- Stage One eligibility is an immutable boundary. Recommendation scoring may order only profiles Stage One returns. It cannot add profiles, relax a restriction, or turn a ranking signal into an eligibility bypass.

## 1. Current architecture audit

### 1.1 Feed retrieval and ordering

**Existing.** GET /discovery/feed is authenticated and rate limited by the discovery controller and guard. The service verifies the viewer's saved discovery mode and profile completion, validates any requested intent against the viewer's saved intent selections, loads a viewer location when relevant, then builds a parameterized PostgreSQL query through Prisma $queryRaw.

For normal Algorithmic and Browse feeds, SQL filters active adult accounts, selected candidate intent, optional age bounds, completed profiles, verified ready age-interview media, at least one ready profile photo, undiscoverability, contact-lock matches, area-exclusion rules, neighbourhood locks, prior actions/saves, blocks, and any requested radius or text filter. The service then loads candidate meeting preferences and checks both users' meeting preferences against each other's gender identity. It also requires a display name and ready photo before returning a card. These are eligibility and visibility checks, not a compatibility score. See [discovery.service.ts](../backend/src/discovery/discovery.service.ts#L290) and [discovery-privacy.service.ts](../backend/src/discovery/discovery-privacy.service.ts#L34).

Ordinary Algorithmic and Browse candidate SQL is ordered by distance from the selected origin when one exists, then profile creation time descending, then user ID ascending. If there is no origin, the distance expression is null and the latter two keys decide order. Distance is returned as a coarse band; the card response sets distanceKm to null. Candidate batches use LIMIT/OFFSET; the service continues reading batches when its post-query meeting-preference check removes rows, then slices the accepted list into the requested page. This is deterministic for an unchanged dataset and ordering, but ranking all eligible candidates by a future score cannot safely paginate the raw SQL batches first. The current feed payload has no compatibility percentage. See [discovery.service.ts](../backend/src/discovery/discovery.service.ts#L361).

**Age filter audit and confirmed rule.** The Dashboard stores age in the shared feedFilters passed for either discovery mode; the feed DTO accepts minAge/maxAge, and the service applies those bounds to Algorithmic and Browse. Browse additionally intersects them with saved BrowsePreference.minAge/maxAge. This matches the confirmed decision: Dashboard Age Range restricts eligibility in both modes, while saved Browse Age Range remains an extra Browse-only restriction. The repository test also confirms saved Browse Interest/Lifestyle filters are not applied to Algorithmic. Algorithmic candidates still need the requested viewer-selected intent. No saved Browse age value is read as an Algorithmic preference. See [ChocolateUserDashboardScreen.tsx](../frontend/Chocolate/app/ChocolateUserDashboardScreen.tsx#L561), [discovery.service.ts](../backend/src/discovery/discovery.service.ts#L337), and [discovery-browse-preferences.spec.ts](../backend/src/discovery/discovery-browse-preferences.spec.ts#L84).

### 1.2 Existing eligibility and safety boundary

**Existing.** The SQL and follow-up service checks together implement the feed path's gates. Privacy and safety include contact-hash locks, undiscoverable profiles, area exclusions, neighbourhood locks, bilateral blocks, account status, and age verification/photo requirements. Viewer meeting preferences must also be mutually compatible with the candidate's preferences. Synthetic-account markers and restrictions are explicit in the service. The direct profile visibility service performs a corresponding eligibility and privacy check.

**Proposed.** Keep these checks in the Stage One path and make Stage Two consume its output. Do not recreate a looser candidate query inside a scoring helper. Revalidate eligibility when serving a stored feed page so that a new block, privacy setting, suspension, or verification change takes effect immediately.

### 1.3 Existing data inventory

| Dimension / purpose | Existing source data | What the current feed does | Stage Two availability and gap |
|---|---|---|---|
| Relationship intent | DatingIntentSelection(userId, intent): serious, casual, flirting, exploring, marriage | Viewer must request an intent already saved by them; normal Algorithmic/Browse candidates must have selected that same value. Users may save multiple intents. | Eligibility only in V1. It is not Profile Creation scoring input; no compatibility taxonomy exists for comparing different intent labels. |
| Meeting preferences | ProfileMeetingPreference plus Profile.genderIdentity | Bilateral preference-to-identity compatibility is an eligibility check. Empty or “Prefer not to say” does not pass. | Already a hard gate. Do not rescore or weaken it. These fields are sensitive identity/preferences and must not be used as a popularity or attractiveness proxy. |
| Profile Creation signals | ProfileInterest, ProfileLifestyle, ProfileValue, ProfileConversationStyle, ProfileLanguage | Explicit self-selected fields are stored on both profiles. Browse filters may separately consume saved Browse Interest/Lifestyle criteria. | V1 scorer reads only the Profile Creation tables. It never reads Browse filter arrays. Each data domain is distinct from the Browse filter with a similar label. |
| Saved Browse criteria | BrowsePreference.minAge, maxAge, interests[], lifestyles[] | Saved age bounds and non-empty Interest/Lifestyle filters restrict Browse candidates. They are not Algorithmic filters or score inputs. | Browse-only eligibility. Never interpret saved Browse age bounds as Algorithmic preferences. |
| Dashboard Age Range | User.dateOfBirth compared with feed minAge/maxAge | The same Dashboard bounds apply to candidate eligibility in Algorithmic and Browse. In Browse, the effective interval is the intersection of Dashboard bounds and saved Browse age bounds. | Eligibility only. Age contributes zero compatibility points. DOB is never returned. |
| Location | PostGIS geography(Point,4326) in ProfileGeoLocation; separate DiscoverySearchPreference origin and radius; area labels; candidate privacy zones/settings | Nearby/location search may apply a radius. Ordinary feeds can order by distance from a stored origin and return a coarse distance band and candidate area label. Viewer coordinates are rounded to 0.01 degrees when loaded as a feed origin. Neighbourhood privacy uses a coarsened viewer point. | Distance is calculable inside PostgreSQL/PostGIS. No candidate “willingness to travel” field is defined separately from their own discovery radius. A stored point or area label can be missing. Never use precise coordinates in the response or explanations. |
| Profile completeness | Profile.completedAt, display name, bio, prompt/answer, languages, Interests, Lifestyles, values, conversation styles, photos | Profile completion is required for viewer and candidate. ProfileService.complete requires a name, meeting preference, bio, photo, language, Interest, Lifestyle, value, and conversation style. Prompt/answer is optional. Feed requires a ready photo and name. | Completion and field presence are available; counts such as ready photos and optional prompt completion can be calculated. Since completion is a Stage One gate, ranking by completeness would mostly reward extra polish, not compatibility. |
| Verification | HumanVerification status/type/processing status; MediaAsset; User.emailVerified, mobileVerified; User.isSynthetic | Candidate feed SQL requires a verified, ready age-interview video. Synthetic profiles still carry an explicit marker and are presented with verified=false. | The required verification state has little eligible-candidate variation. Email/mobile flags are not compatibility signals. Do not give verification “strength” ranking weight beyond Stage One's current requirement. |
| Like / private save | SavedProfile(ownerId,targetId) | Like action upserts a private save; it does not create a new reaction in the current action path. Saved profiles are omitted from ordinary feed results. | Current save state exists, but unsave/deletion means there is no complete long-term Like event history. It is a viewer-pair signal, not a candidate popularity signal. |
| Chocolate / match | ProfileReaction(CHOCOLATE), ProfileReactionHistory, Match | Chocolate is a directed reaction. Match is created only after reciprocal Chocolates, subject to current safety and synthetic rules. | Current state and event history exist for Chocolate; active and unmatched generations are stored. Use pair outcomes only for future evaluation. Matching remains unchanged. |
| Pass / view | ProfileReaction actions PASS and VIEW; ProfileReactionHistory | Pass is a persistent feed-exhaustion record. Explicit VIEW is accepted through the profile action endpoint. Algorithmic feed excludes sent Like/Chocolate/Pass and saved profiles; VIEW is excluded in KISMAT's path but not ordinary Algorithmic feed. | Some pair-level action history exists. A VIEW action is not a reliable feed impression, and the profile GET itself does not create one. No record says a recommendation card was actually rendered or seen. |
| Blocks / reports | UserBlock, UserReport, ModerationAction | Bilateral blocks suppress profiles. Reports and moderation are safety workflows; suspension affects account eligibility. | Available as safety state, not compatibility labels. Never train or rank on reports as a generic negative preference; respect established safety handling. |
| Feed impressions / prior exposure | No recommendation-impression or feed-session model in Prisma | Not recorded as a feed exposure. There is no current session-level duplicate/exposure state. | New persisted session/impression data is needed for reliable cross-page stability and future exposure-based metrics. |
| Redis | DiscoveryRateLimitService and LoginRateLimitService use Redis | Discovery uses Redis for request limits and distinct location-origin limits. It is fail-closed during Redis outages. | No recommendation scores, feed order, impressions, or discovery candidate cache are stored in Redis. Redis is not needed for an initial scoring version. |

The relevant models and indexes are in [schema.prisma](../backend/prisma/schema.prisma#L15), [schema.prisma discovery models](../backend/prisma/schema.prisma#L313), and the PostGIS/privacy migrations. Profile completion rules are in [profile.service.ts](../backend/src/profile/profile.service.ts#L46). Reaction and match behavior is in [discovery.service.ts](../backend/src/discovery/discovery.service.ts#L620).

## 2. Compatibility dimensions

**Confirmed scoring boundary.** V1 uses only explicit, structured Profile Creation data: Interests, Lifestyles, Values, Conversation Styles, and Languages. These are stored on ProfileInterest, ProfileLifestyle, ProfileValue, ProfileConversationStyle, and ProfileLanguage. Do not use DatingIntentSelection, age, gender identity, meeting preferences, BrowsePreference, location, profile quality, or any interaction history as score inputs. Intent, Dashboard age bounds, meeting preference, and other Stage One rules continue to decide candidate eligibility.

Profile Creation also contains free text (bio and prompt answer) and sensitive/basic fields (gender identity and meeting preference). V1 does not score free text: without an approved, transparent text model, raw-text similarity is not a defensible compatibility measure. Gender identity and meeting preferences remain Stage One eligibility data and are not score inputs or explanations.

| Dimension | Source and calculation | Directionality / missing data | Rank? | Privacy and interpretation |
|---|---|---|---|---|
| Interests | Both ProfileInterest sets. For direction A→B, use the share of A's selected Interest values also selected by B. | Calculate A→B and B→A separately. If either side has no usable values, this dimension contributes no points in either direction and reduces evidence coverage. | Yes. Explicit profile data; no Browse filters. | Only use declared profile tags. V1 returns no per-field breakdown or shared-tag explanation. |
| Lifestyle | Both ProfileLifestyle sets, using the same directional set-coverage calculation. | Calculate both directions. Empty or unavailable data contributes zero score weight and lowers coverage; it is never a positive match. | Yes, as an explicit but broad self-description. | Do not invent semantic distances or label one lifestyle better than another. |
| Values | Both ProfileValue sets, using the same directional set-coverage calculation. | Calculate both directions. Missing data contributes no points and lowers coverage. | Yes. This is explicit Profile Creation data, but overlap is not proof of shared conduct or relationship success. | Do not infer personality beyond the selected labels or reveal values in score explanations. |
| Conversation styles | Both ProfileConversationStyle sets, using the same directional set-coverage calculation. | Calculate both directions. Missing data contributes no points and lowers coverage. | Yes. Provides an explainable profile-level signal. | Do not describe an unmatched style as a conflict; don't expose the other profile's detailed selections through the score. |
| Languages | Both ProfileLanguage sets. Use exact shared named languages; the generic value Other is not a matchable language and is omitted from scoring. | Calculate both directions. If either side has no concrete, comparable language value, contribute no points and lower coverage. | Yes, as a low-assumption communication-context signal. | Do not infer fluency beyond selected labels or show hidden language data through a component breakdown. |
| Dating intent | DatingIntentSelection, separate from Profile Creation and used by Stage One. | Not scored. Current feeds require the chosen intent and candidate intent match. | No. | No semantic compatibility map exists; retain its current eligibility role. |
| Meeting preference / identity | ProfileMeetingPreference and Profile.genderIdentity. | Existing bilateral Stage One gate only; not scored. | No. | Sensitive identity and preference data. Never reveal it through a score or explanation. |
| Age | DOB plus Dashboard minAge/maxAge; BrowsePreference age range additionally applies in Browse. | Candidate eligibility only. Dashboard age range applies to Algorithmic and Browse; Browse takes the intersection with saved Browse age bounds. | No score points. | Do not expose DOB or saved Browse bounds. |
| Browse Interest/Lifestyle selections | BrowsePreference arrays. | Browse candidate-selection filters only; never scorer inputs. | No. | They are private discovery controls, not Profile Creation compatibility data. |
| Location | ProfileGeoLocation and DiscoverySearchPreference PostGIS points. | Existing location/radius behavior only. | No score points in V1. | Preserve coarse distance display and all existing privacy controls. |
| Profile quality / verification | Profile completion and media/verification models. | Existing Stage One requirements. | No score points. | No bonus for extra photos, polish, or verification beyond eligibility. |
| Interactions | Saves, reactions, matches, blocks, reports, and views. | Not scored in V1. | No. Future measurement/learning only, with safety records kept out of compatibility labels. | Never use popularity or engagement volume as a V1 compatibility input. |

All completed profiles should have the five controlled data sets because ProfileService.complete requires them. The scorer must still handle empty/legacy/inconsistent records. The onboarding DTO enumerates the allowed tags, but a field's absence must not be replaced with a default positive value.

## 3. Shared compatibility service and mathematical model

### 3.1 Shared calculation

**Proposed service:** a stateless, deterministic ProfileCompatibilityService in the NestJS backend. It accepts only the approved Profile Creation fields and returns the same CompatibilityResult for a given pair and scoring version. Algorithmic uses that result to order candidates; Browse uses the same result to decorate cards while preserving its existing filter and order semantics.

For each dimension d, let A_d and B_d be the usable explicit values from person A and B. Define directional coverage as:

    c_d(A→B) = |A_d ∩ B_d| / |A_d|

This asks how much of A's declared profile information is also present in B's profile. Compute the reverse separately. It does not claim that selected profile tags are partner preferences. If either set is empty or otherwise not comparable, the dimension is unavailable and contributes zero points in both directions.

The five signal domains use equal provisional V1 weights of 0.20 each:

    D(A→B) = Σ_d 0.20 × c_d(A→B)
    D(B→A) = Σ_d 0.20 × c_d(B→A)
    compatibilityPercentage = round(100 × sqrt(D(A→B) × D(B→A)))

Unavailable dimensions contribute zero to the fixed 1.0 denominator. They therefore earn no positive compatibility points and cap the maximum score. This mathematical model is retained as requested; any future change to directional coverage, weights, or geometric combination requires explicit review before implementation.

Define internal dimensionCoveragePercentage as 20 times the number of the five dimensions for which both profiles have comparable, usable data (0–100). Comparability means both sides provided usable data for that dimension; it does not depend on how many tags match. It measures the proportion of dimensions with comparable data. It is not the number of matching tags, overall profile completeness, a confidence probability, or relationship success.

Do not renormalize the compatibility score over only dimensions that happen to be available. Missing dimensions remain zero-point dimensions. A zero score with zero dimension coverage means insufficient comparable information, not demonstrated incompatibility.

For the proposed card response, retain the name evidenceCoveragePercentage for this same dimension-based value, while using dimensionCoveragePercentage internally. The card key is not currently live; it is an additive field in the proposed response contract.

Do not invent low-coverage thresholds. After the scorer runs in shadow mode on actual eligible profile pairs, examine aggregate dimension-coverage distributions, the frequency of unavailable fields, and score distributions at each observed coverage level. Then review candidate display cutoffs against the resulting share of cards affected and representative UI examples. Set any user-facing label thresholds only after that analysis and product approval. Thresholds affect presentation only, never score or ranking.

The 20% weights are provisional V1 weights, not empirically validated relationship-compatibility weights. The repository has no compatibility outcome data establishing that one domain deserves more weight. Equal weighting prevents the number of available labels in a domain from directly setting that domain's weight. Validate the policy on controlled examples and later exposure-aware aggregate outcomes; do not present it as a proven predictor of relationship success.

### 3.2 Numerical examples and mutual-combination choices

**Unequal set sizes.** Let A's Interest set be {Music, Travel} and B's be {Music, Travel, Fitness, Food}. They share the same two tags, but their set sizes differ:

    c_Interest(A→B) = 2 / 2 = 1.00
    c_Interest(B→A) = 2 / 4 = 0.50

Thus the Interest dimension is asymmetric even though both selected the same shared tags. This directional coverage deliberately reflects how much of each person's declared set is represented in the other profile; it can penalize a broader set. The five domains still have fixed equal weights.

If the other four dimensions are fully comparable with directional coverage 1.00, then D(A→B)=1.00 and D(B→A)=0.90, so the mutual score is round(100 × sqrt(1.00 × 0.90)) = 95%. If Interests is the only comparable dimension, D(A→B)=0.20 and D(B→A)=0.10; the score is round(100 × sqrt(0.20 × 0.10)) = 14%, with dimensionCoveragePercentage 20%. The remaining four dimensions earn no points because their data is unavailable.

**Combination choices.** Suppose the dimension-weighted directional values are D(A→B)=0.90 and D(B→A)=0.10:

| Combination | Result | Consequence |
|---|---:|---|
| Arithmetic mean | 50% | Treats this pair the same as a balanced 0.50/0.50 pair, so a very strong one-way direction can conceal a weak reverse direction. |
| Geometric mean | 30% | sqrt(0.90 × 0.10) = 0.30; discounts asymmetry without making every nonzero weaker direction an absolute veto. |
| Minimum-direction | 10% | Strictly takes min(0.90, 0.10); highly mutual, but one low or noisy direction determines the entire result. |
| Weighted mutual (recommended) | 30% | First applies the five explicit dimension weights inside each direction, then geometrically combines both directions. It retains reviewable signal weights and does not allow the high side to conceal the low side. |

The geometric and weighted-mutual rows have the same numeric result for these already-aggregated direction values. Weighted mutual is the two-stage method (weighted dimension aggregation, then geometric combination), not a different scalar mean; its weights determine how each direction is built from profile signals.

A balanced pair with D(A→B)=0.50 and D(B→A)=0.50 scores 50% under the geometric formula, above the one-sided pair's 30%. Arithmetic averaging permits compensation across directions. Minimum-direction is stricter but can overreact to a low or noisy input. The weighted mutual design is recommended because its dimension weights are explicit and the geometric combination limits one-sided outcomes.

### 3.3 Input and output contracts

**Input contract (internal):**

    ProfileCompatibilityInput {
      interests: string[] | null
      lifestyles: string[] | null
      values: string[] | null
      conversationStyles: string[] | null
      languages: string[] | null
    }

Both sides use the same shape. IDs, DOB, BrowsePreference, intent, location, verification, reactions, impression counts, report data, and free text are intentionally absent from this contract. The caller passes only a Stage One-eligible viewer/candidate pair.

**Output contract (internal and additive card field):**

    CompatibilityResult {
      percentage: integer from 0 to 100
      dimensionCoveragePercentage: integer from 0 to 100
      scoreVersion: "profile-v1"
    }

No directional values, per-field scores, shared tag lists, hidden preferences, or personalized reason codes are returned. Internal dimensionCoveragePercentage is serialized as evidenceCoveragePercentage in the proposed card response. It measures dimensions with comparable data, not confidence probability, profile completeness, matched-tag count, or relationship success. A zero score with zero coverage means insufficient comparable information, not demonstrated incompatibility.

The profile-card API design adds:

    compatibility: {
      percentage: number
      evidenceCoveragePercentage: number
      scoreVersion: "profile-v1"
    }

Every Algorithmic and Browse card gets this object. The frontend displays the percentage with a short explanation such as “Based on the profile details available; this is an estimate, not a prediction or guarantee.” When evidence coverage is low, the UI adds an insufficient-information label. The cutoff for that label needs product review; the API continues returning raw coverage so the frontend does not guess. No component explanation is returned in V1, avoiding leakage about private choices.

## 4. Weights and review alternatives

| Profile Creation dimension | Provisional weight | Justification |
|---|---:|---|
| Interests | 0.20 | A useful shared-activity/conversation signal, with no repository evidence justifying more importance than other domains. |
| Lifestyle | 0.20 | Broad self-description; equal weighting avoids inventing a stronger semantic relationship. |
| Values | 0.20 | Explicit and potentially meaningful, but still only selected labels. No evidence supports a higher weight. |
| Conversation styles | 0.20 | Explicit profile data relevant to interaction, with no validated reason to dominate. |
| Languages | 0.20 | Exact common-language data is available, but it does not establish fluency or relationship quality; its equal value is a neutral prototype choice to review. |
| Age, intent, Browse filters, location, quality, engagement | 0.00 | Eligibility, filter, or excluded signal by confirmed decision; none contributes compatibility points in V1. |

These equal weights are preferable to fabricated precision because the source contains no compatibility outcomes calibrated against exposure. Before rollout, review pair examples, scoring coverage, and rank movement. Changing weights is a product/model decision that should increment scoreVersion and create a new feed session.

## 5. Shared service, feed integration, and pagination

### 5.1 Shared compatibility service

ProfileCompatibilityService is the single source of the compatibility result. It is stateless and deterministic, takes only the five approved Profile Creation sets from both users, and returns percentage, evidence coverage, and score version. It does not query BrowsePreference or read interactions. The exact same service and version are used by both Algorithmic and Browse.

PostgreSQL remains authoritative for Stage One. After the eligible candidate IDs are known, one batched feature query loads the five Profile Creation sets for the viewer and eligible candidates. The NestJS service calculates each result; do not issue one query per candidate. For Algorithmic, load and score the full Stage One-eligible set before pagination so a high-score candidate cannot be skipped by an earlier distance-ordered batch. For Browse, score the eligible page after the existing Browse filters have selected its candidates; if a full ordered Browse session is materialized, score every candidate included in that snapshot.

### 5.2 Mode behavior

- **Algorithmic:** Stage One applies the Dashboard Age Range and all current eligibility/privacy rules. The user-selected intent remains the existing eligibility constraint. Compatibility percentage descending is the V1 ranking criterion, followed only by deterministic tie-breaking (candidate ID ascending). Evidence coverage is not a ranking bonus or tie-breaker. No diversity re-ranking is used in V1. Age is not a score component.
- **Browse:** Stage One applies the Dashboard Age Range, saved Browse Age Range intersection, and saved Browse Interest/Lifestyle filters as it does today. The shared score is attached to every returned card, but does not reorder candidates or change any Browse filter semantics. Browse retains its existing distance/profile-created/user-ID ordering.
- **Both:** Every returned profile card includes the same compatibility response object described in Section 3.3. The frontend displays it with the same explanatory text in both modes. It is a profile-data comparison, not a prediction or guarantee.

The response addition is:

    compatibility: {
      percentage: integer from 0 to 100
      evidenceCoveragePercentage: integer from 0 to 100
      scoreVersion: "profile-v1"
    }

No score component values or hidden preference data are returned. A low-coverage score is accompanied by an insufficient-information label; the precise UI threshold remains open for review. A 0% score with 0% coverage means no comparable evidence, not a known incompatibility.

### 5.3 PostgreSQL and PostGIS

Use PostgreSQL for Stage One eligibility, batched Profile Creation feature retrieval, and session persistence. Use the pure NestJS service for the weighted score and deterministic Algorithmic ordering. This keeps scoring testable and avoids N+1 queries. Do not page the Algorithmic candidate query before scoring. For larger eligible populations, move measured set aggregation or score calculation into a PostgreSQL CTE only if transfer or service memory becomes material; retain the same scorer contract and result semantics.

Existing useful indexes include primary/unique (userId,value) keys for profile tags, (actorId,targetId,action) uniqueness for reactions, owner/target saved-profile keys, both block directions, and a GIST index on ProfileGeoLocation.location. Profile Value, ConversationStyle, and Language use the same user-first composite key pattern. Privacy-zone spatial indices and verification/photo user/type indices also exist. No recommendation score index or feed-order index currently exists.

Before adding indexes, inspect EXPLAIN (ANALYZE, BUFFERS) on representative eligible populations. Evaluate the User.dateOfBirth index only for Dashboard Age Range filtering if query plans justify it; evaluate any reverse tag lookup or session-item index only from measured plans. Do not add indexes speculatively. A GIST point index helps radius predicates, but no location score is used in V1.

### 5.4 Stable sessions and pagination

Use PostgreSQL-backed feed snapshots for Algorithmic and Browse. A snapshot stores the viewer ID, mode, active filter fingerprint and inputs, ranking version, immutable ordered candidate IDs and scores, current browsing ordinal, and page size. Separate page checkpoints store the candidate IDs returned for each continuation request; cursor records store only token hashes and next ordinals. Do not duplicate raw profile fields. Snapshots are independent of authentication sessions and survive logout and authentication-token expiry. Explicit refresh or a relevant setting change supersedes the prior active snapshot. Account deletion cascades to its snapshots. No automatic snapshot expiry or cleanup is implemented; retention limits require measured storage data and a separate product/operations decision.

**Filter binding.** Build a keyed digest from canonicalized active eligibility/filter inputs: mode, requested intent, Dashboard age bounds, Browse Age Range and Browse Interest/Lifestyle selections when in Browse, text/gender filters if present, and active location-search/radius parameters if present. Include the ranking version for the computed snapshot. Store the digest rather than duplicating raw preference arrays or precise coordinates in session rows. Do not include a Browse-only value in Algorithmic score inputs. On every cursor request, recompute the digest from the authenticated request and current saved filter state. A mismatch invalidates that cursor and requires a fresh feed session.

**Opaque cursor.** Return an unguessable HMAC-derived continuation token that resolves server-side to a snapshot and next ordinal. Do not expose sequential session or user IDs in the token. Store a hash of the token rather than its plaintext. A cursor is valid only for its authenticated viewer, active snapshot, bound filter fingerprint, and expected ordinal; token possession alone never authorizes access. Cursors have no independent expiry in V1. Resume can issue a new cursor from the saved browsing position, so auth expiry and cursor loss do not delete or strand the snapshot.

**Stable order.** Freeze session ordering when the session is created. Algorithmic order is compatibility percentage descending, then candidate ID ascending as the deterministic tie-break. Evidence coverage does not affect order. Browse order is the existing deterministic distance/profile-created/user-ID order; the shared score is attached without reordering. Refresh creates a new snapshot and ordering. A changed filter fingerprint rejects the old cursor and starts a new session when requested. Do not silently continue an old order under new filters.

**Concurrent pages and duplicate prevention.** Session ordinals are unique and pages advance by the last ordinal scanned, not by the count of profiles returned. Use a transaction and session-row lock or equivalent compare-and-swap when advancing cursor state. Store a page checkpoint with a unique key for the incoming cursor position so concurrent/retried requests resolve to the same page boundary rather than advancing twice. Repeating the same cursor is idempotent and may return that same page; clients should merge by candidate ID. Distinct successive pages scan non-overlapping ordinal ranges, and the unique session-item constraint prevents duplicate profiles in the snapshot. The response cursor advances past skipped items as well as returned items.

**Immediate Stage One revalidation.** Before returning any session item, re-run all applicable Stage One eligibility and privacy checks for its candidate ID using the active mode, age bounds, intent, Browse filters, actions, account/verification state, blocks, and privacy settings. Do not trust session-time eligibility. If a profile becomes ineligible after session creation, omit it immediately, advance past its ordinal, and continue scanning later ordinals to fill the page. Never insert it again or promote another profile by changing the frozen ordering. If no eligible items remain, return an exhausted page. A newly eligible profile is not appended to the existing snapshot; refresh to discover it.

**Snapshot retention and errors.** V1 does not expire snapshots or delete them on logout, authentication expiry, cursor loss, or explicit refresh. Refresh supersedes the old snapshot, and account deletion removes it through the owner cascade. A malformed, unknown, wrong-viewer, inactive-snapshot, or unknown-cursor request returns a generic unavailable/invalid-cursor response without revealing whether another viewer owns a snapshot. A successful resume issues a current continuation token from the retained browsing ordinal. Snapshot caps and archival/deletion policy remain open pending measured storage growth and product/operations review; no duration or cap is assumed.

The current integer page API would need an additive cursor/session contract to provide these guarantees; no API is changed by this design document. Browse filters and ordering remain unchanged.

Diversity re-ranking is removed from V1. It may be proposed later as a separately measured Algorithmic-only experiment, subordinate to the compatibility order and requiring review before implementation. Within-session snapshots prevent repeats across pages; cross-session exposure suppression requires an actual-card impression event. The current VIEW action records profile view, not feed-card impression.

## 6. Learning and future measurement

No machine learning is proposed for V1. Treat interaction data as outcomes for measuring the explainable score, not as compatibility features that rank a profile by how much attention they receive.

| Signal | Existing availability | Safe use for measurement / future personalization |
|---|---|---|
| Feed impression | Not modeled | Add only with a clear client event definition (card actually shown), deduplication, and retention. It is the denominator for view/interest rates. A feed response alone only proves the server returned the card. |
| Profile view | VIEW action state/history when explicitly posted | Can measure a pair's progression after reliable exposure attribution exists. It is not itself proof of compatibility. |
| Like/private save | Current SavedProfile state; incomplete event history | Treat as a weak, private viewer-pair positive. Do not show the saver to the target or infer mutual interest. Add event capture only if the user authorizes analytics semantics and retention. |
| Chocolate | Directed current state plus reaction history | Stronger expressed interest from one person, but not reciprocal compatibility by itself. Measure response conditional on actual exposure and opportunity. |
| Reciprocal Chocolate / Match | Match rows are created by reciprocal Chocolate in existing logic | Strongest existing positive outcome for retrospective evaluation. Leave match creation and behavior untouched. Avoid counting repeated generations as independent users without accounting for pair history. |
| Pass | Current state plus history | Negative feedback for that viewer-candidate pair and a current feed suppression signal. It should not reduce the candidate's global ranking for other viewers. |
| Block | Current pair safety state; no unblock history | Safety suppression only. Do not convert a block into a popularity or global compatibility penalty. |
| Report | UserReport and moderation state | Safety review/action only. It is not a generic dislike label. Keep it out of ranking/training labels; existing safety eligibility remains authoritative. |

Useful initial metrics: eligible candidates scored per query, dimension-coverage distribution, page latency, score-component distributions, impressions per eligible profile (once implemented), profile-open rate per impression, Chocolate rate per impression, reciprocal Chocolate/Match rate per impression, pass rate, and safety events. Break metrics down by ranking version and dimension-coverage cohort; avoid identifying users in reporting. Use a held-out offline comparison or a small controlled ordering experiment after review. Report uncertainty and exposure differences; do not tune solely for raw match count, since popular profiles get more exposure.

## 7. Performance, scalability, and caching

Let N be the Stage One eligible population for a viewer/intent and K the requested page size (currently at most 30). Feature aggregation is O(N × T) where T is small bounded tag-set size; sorting is O(N log N) or O(N log K) for a top-K query. Stage One filters and spatial privacy checks dominate query cost. Repeating a complete sort on every page is wasteful, hence the session snapshot.

For the initial population, keep candidate retrieval, feature selection, and session storage in PostgreSQL; calculate the score in NestJS as described above. Do not add a recommendation cache in Redis. Existing Redis remains responsible for rate limits. Candidate attributes and privacy state change often enough that a cache risks serving a stale restricted profile; a database snapshot plus per-page Stage One recheck is easier to reason about. Session item rows are a short-lived ordering snapshot, not an authority to reveal profiles.

At larger scale, first measure the eligible-pool size and query plans. Then consider (in order) a bounded prefiltered candidate pool that is still strictly Stage One eligible; cached per-profile feature aggregates invalidated on profile/preference updates; an asynchronously refreshed recommendation candidate snapshot in PostgreSQL; and only then a distributed cache if database measurements justify it. Any materialized candidate pool must reapply current privacy, block, account, verification, and interaction suppression before response. Partition large append-only impression/event tables by time and apply retention. Do not introduce a queue, vector database, or model-serving service for this rules-based V1.

## 8. Privacy and safety safeguards

- Eligibility is decided before score calculation and rechecked before delivery. A score cannot revive a blocked, undiscoverable, suspended, unverified, incomplete, out-of-age, meeting-preference-incompatible, or otherwise Stage One-ineligible profile.
- Keep contact-lock HMAC digests, email, mobile, reports, moderation notes, raw DOB, and exact geographic points out of score features and logs.
- V1 returns no personalized score explanations or component breakdowns. Keep reciprocal Chocolate state, private saves, Browse criteria, identity, and meeting preferences out of the score response; never imply that the other person is interested in the viewer.
- Return the existing coarse location band/area label. Do not return component values that expose exact distance or another person's age range/Browse criteria.
- Don't use incoming Like/Chocolate volume, views, follower-like counts, activity frequency, or synthetic engagement as compatibility. Synthetic profile status/interaction rules remain as currently implemented.
- Apply retention and access controls to score snapshots and future impression events. Store only candidate IDs, ordering metadata, score version, and minimum analytics needed; avoid duplicating full profile features in snapshots.

## 9. Testing strategy

These are proposed tests for implementation; none were run for this documentation-only revision.

1. **Dashboard age eligibility:** Algorithmic candidates obey Dashboard minAge/maxAge; Browse obeys the intersection of Dashboard and saved Browse age bounds. Confirm age changes affect eligibility only, never score.
2. **Browse filter separation:** saved Browse Interest/Lifestyle filters continue selecting Browse candidates only and do not alter compatibility results. Algorithmic does not load BrowsePreference for eligibility or scoring.
3. **Stage One parity:** for both modes, results remain a subset of the current eligible IDs, including intent, age, meeting preference, privacy, verification, block, save/action, and Browse cases. Include eligibility changes after session creation.
4. **Scorer contract:** profile-v1 accepts only Interests, Lifestyle, Values, Conversation Styles, and Languages. Mutating DOB, intent, Browse preferences, location, verification, reactions, views, saves, matches, popularity, or reports does not change a score.
5. **Directional sets and mutuality:** the 2-tag/4-tag shared-two-tag example returns directional Interest coverage 1.00 and 0.50; test asymmetric and balanced pair outcomes and the equal 20% domain weights.
6. **Missing data and dimension coverage:** unavailable dimensions earn zero points and reduce dimensionCoveragePercentage without renormalization. Coverage changes with comparable dimensions, not matched-tag count or completeness. Zero score/zero coverage is labeled insufficient information.
7. **Shared service/card contract:** same pair and score version produce the same result in Algorithmic and Browse. Every card carries percentage, evidenceCoveragePercentage, and scoreVersion; no private component breakdown is returned.
8. **Ranking:** Algorithmic sort is exactly percentage descending then candidate ID ascending. Coverage is not a bonus/tie-break; no diversity re-ranking or behavioral signal changes V1 order. Browse retains existing order.
9. **Cursor security and binding:** cursors are unguessable and opaque, stored hashed, bound to authenticated viewer/session/filter fingerprint, and do not disclose whether another viewer owns a session.
10. **Cursor lifecycle:** test malformed, unknown, wrong-viewer, and filter-mismatched cursors; verify a lost cursor can be reissued by resuming the retained snapshot, auth expiry does not delete it, and explicit refresh supersedes it.
11. **Concurrent pagination:** parallel/retried requests with the same cursor resolve to one stable checkpoint/page; successive cursor ranges do not overlap; unique session-item constraints reject duplicate candidate IDs.
12. **Eligibility changes:** a newly blocked, private, suspended, out-of-age, or otherwise Stage One-ineligible profile is skipped immediately and the cursor advances; a newly eligible profile is not appended until refresh.
13. **Privacy and operations:** no DOB, precise location, Browse preferences, contact digests, reports, or reciprocal reaction state appears in responses/logs. Measure batched query cost, eligible-set size, latency, dimension coverage, session storage, and cleanup load without raw profile text or identifiers.

## 10. Phased implementation plan

| Phase | Work | Exit condition |
|---|---|---|
| 0. Review the contract | Confirm the five Profile Creation domains, retained directional formula and provisional 20% weights, internal/public coverage names, generic low-data messaging approach, and additive cursor/card response contract. Do not choose display thresholds or snapshot retention caps yet. | Scoring and API/session contracts are reviewed; operational values remain open until measured. |
| 1. Analyze actual profiles | In shadow mode, calculate profile-v1 results without changing feed order. Produce aggregate dimension-coverage distributions, missing-field rates, set-size effects, score distributions by coverage, and candidate-card prevalence under possible display thresholds. | Product can choose any label threshold from actual distributions and representative UI examples; no threshold is assumed beforehand. |
| 2. Pure shared scorer | Implement the stateless NestJS service and contract, then verify set-size, missing-data, and excluded-input behavior. | Deterministic result/coverage for a pair is identical across modes. |
| 3. Feed integration | Add compatibility response to all cards, rank Algorithmic only by percentage descending and candidate ID, and leave Browse ordering/filter semantics unchanged. Preserve Stage One. | Parity and response checks hold; observed latency and rank distribution are reviewed. |
| 4. PostgreSQL sessions/cursors | Implement viewer-bound, filter-bound snapshots, opaque cursors, immutable items, page checkpoints, resumable browsing position, idempotent advancement, and per-page Stage One revalidation. Keep snapshots through logout/auth expiry; leave caps and retention policy open for measured operational review. | Concurrent requests are idempotent; distinct pages do not overlap; ineligible profiles are suppressed immediately. |
| 5. Controlled rollout and later measurement | Roll out the card score and Algorithmic ordering with score version and aggregate metrics. Consider actual-card impressions and future diversity experiments separately after V1 review. | No Stage One/privacy regression; any later behavioral or diversity change receives separate review. |

## 11. Decision register

### Confirmed decisions

- Dashboard Age Range restricts candidates in Algorithmic and Browse. Browse intersects it with saved Browse Age Range.
- Browse Interest/Lifestyle filters remain Browse-only and are not scoring inputs.
- Both modes use one compatibility calculation based only on Interests, Lifestyle, Values, Conversation Styles, and Languages from Profile Creation.
- The five dimensions retain equal 20% provisional V1 weights, directional set coverage, and geometric-mean mutual scoring. These weights are not empirically validated.
- Age, intent, location, profile quality, interactions, popularity, and engagement do not contribute score points in V1.
- Algorithmic ranks by compatibility percentage descending with deterministic tie-breaking only. Evidence coverage is not a ranking bonus. No diversity re-ranking in V1.
- Browse displays the same score but keeps its current ordering and filters.
- Missing data earns no positive points. Zero score with zero coverage means insufficient comparable information, not demonstrated incompatibility.
- Stage One eligibility/privacy remains authoritative. No ML or behavioral ranking in V1. Like, Chocolate, and reciprocal Match mechanics remain unchanged.

### Provisional decisions

- Directional set coverage treats self-selected profile tags as evidence coverage, not partner preferences. Unequal set sizes can produce asymmetric coverage and lower a broad set's directional score.
- Languages use exact shared named values; generic Other contributes no match evidence.
- The proposed internal name is dimensionCoveragePercentage; the proposed card field remains evidenceCoveragePercentage for clarity/continuity.
- User-facing explanation is generic and non-predictive, with no per-field reasons or hidden preference details.

### Decisions requiring actual data analysis

- The distribution of dimension coverage, unavailable data, and score changes caused by unequal tag-set sizes.
- Whether and where a low-coverage display label should appear. Analyze actual profile distributions and resulting card prevalence first; no threshold is set here.
- Snapshot storage growth, any future cap, archival/deletion policy, and cleanup cadence. Snapshots do not expire in V1; measure eligible-pool sizes, active-session concurrency, and storage before making a separate retention decision.
- Database indexes and performance targets for session tables, scoring feature retrieval, and cursor/page checkpoints; use representative query plans and measurements.

### Decisions requiring explicit approval before implementation

- Any change to the retained formula, directional set-coverage definition, five dimensions, or provisional weights.
- The additive feed API contract for compatibility fields and cursor/session requests, including exact invalid-cursor status codes and client retry behavior. Cursors do not expire independently in V1.
- Low-coverage label wording and its threshold after the data analysis above.
- Any future snapshot cap, archival/deletion policy, or cleanup schedule after measurement and operational review. No automatic snapshot expiry is implemented in V1.
- Any diversity re-ranking or behavioral signal experiment after V1; neither is an implementation requirement for V1.

## 12. Audit source map


- Feed query, filters, current ordering, batch pagination, and card assembly: [backend/src/discovery/discovery.service.ts](../backend/src/discovery/discovery.service.ts#L290)
- Bilateral meeting-preference/privacy visibility checks: [backend/src/discovery/discovery-privacy.service.ts](../backend/src/discovery/discovery-privacy.service.ts#L34)
- Profile fields and completion rules: [backend/src/profile/profile.service.ts](../backend/src/profile/profile.service.ts#L20)
- Profile Creation field choices and value sets: [backend/src/profile/dto/profile-onboarding.dto.ts](../backend/src/profile/dto/profile-onboarding.dto.ts#L1)
- Dashboard shared feed-filter state and requests for both modes: [frontend/Chocolate/app/ChocolateUserDashboardScreen.tsx](../frontend/Chocolate/app/ChocolateUserDashboardScreen.tsx#L759)
- Intent, profile tags, saved Browse preferences, geo/privacy, reactions, history, and saved profiles: [backend/prisma/schema.prisma](../backend/prisma/schema.prisma#L76)
- Current explicit Algorithmic-vs-Browse preference behavior: [backend/src/discovery/discovery-browse-preferences.spec.ts](../backend/src/discovery/discovery-browse-preferences.spec.ts#L84)
- PostGIS GIST indexes and reaction/history/block table indexes: [discovery privacy migration](../backend/prisma/migrations/20261120100000_discovery_privacy/migration.sql#L7), [social-safety migration](../backend/prisma/migrations/20261127180000_social_safety_modules/migration.sql#L31)
- Redis discovery rate limits and hashed keys: [backend/src/discovery/discovery-rate-limit.service.ts](../backend/src/discovery/discovery-rate-limit.service.ts#L27)


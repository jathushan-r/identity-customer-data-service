<!-- Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
Licensed under the Apache License, Version 2.0: http://www.apache.org/licenses/LICENSE-2.0 -->
# Wayfinder sample

Wayfinder is a small travel site that shows how Customer Data Directory (CDD) builds a customer profile. Visitors browse and save trips as guests. When they sign in with WSO2 Identity Server, CDD unifies the guest profile with their account. The sample also covers consent, recommendations and a newsletter with its own consent. Fuzzy email matching and a review queue for possible matches are optional.

An Express backend signs visitors in and calls CDD. It keeps every token and client secret out of the browser.

## Prerequisites

- Node.js 22.12 or later
- WSO2 Identity Server 7.3.0 and CDD, connected, with CDD enabled for your organization. See the [installation guide](../../../docs/guides/on-prem-installation.md).
- An Identity Server administrator account

## Set up

From this folder:

```bash
npm ci
export NODE_EXTRA_CA_CERTS="<CDD_HOME>/repository/resources/security/server.crt"
export IS_ADMIN_USERNAME=admin
read -rs IS_ADMIN_PASSWORD && export IS_ADMIN_PASSWORD
npm run setup
```

`NODE_EXTRA_CA_CERTS` makes Node.js trust the default self-signed certificate. Leave it out if your servers use publicly trusted certificates.

Setup registers the applications and CDD resources that the sample needs, and writes their credentials to `backend/.env`. Setup is safe to run again. Apart from the options described below, it changes only resources it created.

If self-registration is off, visitors can't create accounts. Turn it on in the Console, or run `npm run setup -- --enable-self-signup`. This changes an organization-wide setting, and cleanup restores it.

The sample expects IS on `https://localhost:9443` and CDD on `https://localhost:8900`. If yours differ, set `IS_BASE_URL` and `CDD_BASE_URL` before setup.

## Run

```bash
npm run dev
```

Open <http://localhost:3000>. To run the production build instead, use `npm run build` and then `npm start`.

## Try it

Open the **Developer view** from the header to see each CDD call the backend makes for you and the profile as CDD returns it.

| Try | What happens |
| --- | --- |
| Accept **Yes, remember**, pick a cabin, then view and save Lisbon and Kyoto. Then select **Sign in** and register. After registering, sign in again. | Your guest trips and cabin move to your account. **Your trips** marks them **Saved as guest**. |
| Sign out, save another destination as a guest, and sign in to the same account. | The account keeps the trips from both visits. |
| View and save Lisbon, then return to the home page. | **Recommended for you** suggests similar destinations, putting what you saved before what you explored or viewed. |
| Decline personalization and subscribe to the newsletter. | The two consents are independent: the newsletter works with personalization off. |

Use **Start over** on the **Session** tab to try again as a new visitor.

This sample links the guest profile with the `POST /profiles/link` API after sign-in. To link through the browser cookie instead, see [Cookies and session tracking](../../../docs/concepts/profiles.md#cookies-and-session-tracking).

## Optional: fuzzy matching and the review queue

CDD can also unify profiles whose email addresses are alike, and send pairs that are similar but not similar enough to merge on their own to a review queue. This is off by default. To turn it on, run setup with `--fuzzy-matching`, then restart the app:

```bash
npm run setup -- --fuzzy-matching
```

Fuzzy matching must be enabled in CDD (`identity_resolution.fuzzy_matching_enabled: true` in its `deployment.yaml`). Setup then adds:

- a fuzzy matching rule on the email address, unless the organization already has a rule on it
- a sign-in application and a machine-to-machine application for the review queue
- the **Review administrator** and **Review viewer** roles, and gives your administrator account the **Review administrator** role. To give it to a different user, use `--admin-user=<username>`, which also turns on fuzzy matching.
- `FUZZY_MATCHING=true` in `backend/.env`

| Try | What happens |
| --- | --- |
| As a guest, enter an address similar to an account's address on the **Matching** tab of the developer view. | CDD merges the profiles or raises a review task, depending on the matching rules. CDD ignores placeholder domains such as `example.org` when matching, so use another domain for both addresses. |
| Select **Review queue** in the developer view and sign in as a reviewer. | Review administrators can merge or keep a pair separate. Review viewers can only read. |

Email matching and the review queue work only when the app and CDD run on localhost, and setup refuses `--fuzzy-matching` otherwise. Use a test environment, because email matching can merge real profiles.

To turn the feature off, set `FUZZY_MATCHING=false` and restart. This hides the feature in the app but leaves the matching rule in CDD, where it still applies. To remove the rule and the review resources, run `npm run cleanup`, then `npm run setup` without the flag. If you set up an earlier version of this sample, do the same to get the default setup.

## Configuration

Setup fills in `backend/.env`. To configure the sample by hand, register the applications in the Console and copy `backend/.env.example` to `backend/.env`.

| Variable | Purpose |
| --- | --- |
| `APP_BASE_URL`, `IS_BASE_URL`, `CDD_BASE_URL` | Where the app, the Identity Server and the CDD API run |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Customer sign-in application |
| `CDD_CLIENT_ID`, `CDD_CLIENT_SECRET` | Machine-to-machine application the backend uses to call CDD |
| `FUZZY_MATCHING` | `true` turns on fuzzy email matching and the review queue. The default is `false`. |
| `ADMIN_OIDC_CLIENT_ID`, `ADMIN_OIDC_CLIENT_SECRET` | Review queue sign-in application. Required when `FUZZY_MATCHING` is `true`. |
| `REVIEW_CLIENT_ID`, `REVIEW_CLIENT_SECRET` | Machine-to-machine application with review permissions only. Required when `FUZZY_MATCHING` is `true`. |

To let someone review matches, assign them the **Review administrator** or **Review viewer** role in **Console** > **User Management** > **Roles**.

## Clean up

With the administrator credentials exported as in setup, run:

```bash
npm run cleanup
```

Cleanup removes the applications, roles, API resource and matching rule that setup created, and turns `FUZZY_MATCHING` off. It leaves users, profiles, profile attributes and consent categories in place and lists them, so you can remove them in the Console.


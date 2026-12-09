<!-- Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
Licensed under the Apache License, Version 2.0: http://www.apache.org/licenses/LICENSE-2.0 -->
# Wayfinder sample

Wayfinder is a small travel site that shows how Customer Data Directory (CDD) builds a customer profile. Visitors browse and save trips as guests. When they sign in with WSO2 Identity Server, CDD unifies the guest profile with their account. The sample also covers consent, engagement scoring, a newsletter with its own consent, email matching and a review queue for possible matches.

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

Setup registers the applications, roles and CDD resources that the sample needs, and writes their credentials to `backend/.env`. It also gives your administrator account the **Review administrator** role. Setup is safe to run again, and it never changes resources it did not create.

- If self-registration is off, visitors can't create accounts. Turn it on in the Console, or run `npm run setup -- --enable-self-signup`. This changes an organization-wide setting, and cleanup restores it.
- To give the review role to a different user, run `npm run setup -- --admin-user=<username>`.

The sample expects IS on `https://localhost:9443` and CDD on `https://localhost:8900`. If yours differ, set `IS_BASE_URL` and `CDD_BASE_URL` before setup.

## Run

```bash
npm run dev
```

Open <http://localhost:3000>. To run the production build instead, use `npm run build` and then `npm start`.

## Try it

Open the **Developer view** from the header to see each CDD call the backend makes for you, the profile as CDD returns it, and the engagement score.

| Try | What happens |
| --- | --- |
| Accept **Yes, remember**, pick a cabin, then view and save Lisbon and Kyoto. Then select **Sign in** and register. After registering, sign in again. | Your guest trips and cabin move to your account. **Your trips** marks them **Saved as guest**. |
| Sign out, save another destination as a guest, and sign in to the same account. | The account keeps the trips from both visits. |
| View Lisbon, open its sample itinerary, and save it. Then open the **Scoring** tab. | The score is 6: view 1 + itinerary 2 + save 3. Recommendations follow your interests. |
| Decline personalization and subscribe to the newsletter. | The two consents are independent: the newsletter works with personalization off. |
| As a guest, enter an address similar to an account's address on the **Matching** tab. | CDD merges the profiles or raises a review task, depending on the matching rules. |
| Select **Review queue** in the developer view and sign in as a reviewer. | Review administrators can merge or keep a pair separate. Review viewers can only read. |

Use **Start over** on the **Session** tab to try again as a new visitor. Email matching and the review queue work only when the app runs on localhost. Use a test environment for email matching, because it can merge real profiles.

This sample links the guest profile with the `POST /profiles/link` API after sign-in. To link through the browser cookie instead, see [Cookies and session tracking](../../../docs/concepts/profiles.md#cookies-and-session-tracking).

## Configuration

Setup fills in `backend/.env`. To configure the sample by hand, register the applications in the Console and copy `backend/.env.example` to `backend/.env`.

| Variable | Purpose |
| --- | --- |
| `APP_BASE_URL`, `IS_BASE_URL`, `CDD_BASE_URL` | Where the app, the Identity Server and the CDD API run |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Customer sign-in application |
| `CDD_CLIENT_ID`, `CDD_CLIENT_SECRET` | Machine-to-machine application the backend uses to call CDD |
| `ADMIN_OIDC_CLIENT_ID`, `ADMIN_OIDC_CLIENT_SECRET` | Review queue sign-in application |
| `REVIEW_CLIENT_ID`, `REVIEW_CLIENT_SECRET` | Machine-to-machine application with review permissions only |

To let someone review matches, assign them the **Review administrator** or **Review viewer** role in **Console** > **User Management** > **Roles**.

## Clean up

With the administrator credentials exported as in setup, run:

```bash
npm run cleanup
```

Cleanup removes the applications, roles, API resource and matching rule that setup created. It leaves users, profiles, profile attributes and consent categories in place and lists them, so you can remove them in the Console.


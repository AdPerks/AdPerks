# AdPerks

AdPerks is a sponsor-funded campaign platform in development. It is designed to connect approved sponsor campaigns with participating members through transparent campaign records and auditable activity.

## Current allocation model

The current campaign allocation policy is:

- **40% — Member reward pool**
- **60% — AdPerks platform pool**

The allocation is calculated from a campaign's recorded sponsor budget. It is not a promise of earnings, a guaranteed return, or proof that a sponsor has paid. A campaign is not funded or activated merely because it has been created.

## Current project status

The repository includes:

- Public AdPerks website and account interface.
- Sponsor application intake and an administrator review workflow.
- Sponsor proposal page and prepared follow-up email links. Follow-up emails are not sent automatically.
- Sponsor application activity history for administrator review.
- Campaign administration and member campaign participation records.
- A campaign-view review queue for administrators.
- A reward ledger foundation that records eligible rewards as pending credits after an authorized review.
- A hardened sponsor-activity audit trigger with an explicit empty SQL search path (`supabase/sponsor_activity_security_hardening.sql`).

## Important launch limitations

AdPerks is not yet a fully operational paid-rewards service.

- No sponsor partnership or sponsor payment should be assumed unless independently verified and documented.
- No real ad-view provider integration or trusted server-side event verification is currently established by the review queue alone.
- A manually reviewed campaign-view record is not, by itself, proof of a genuine ad impression or completed sponsor action.
- Reward ledger credits are not cash payouts. Payment processing, withdrawals, and payout reconciliation are not represented as operational.
- Do not present preview, test, or pending records as actual earnings.
- Do not request or accept sponsor payments until the sponsor agreement, funding verification, campaign terms, and operational controls are approved.

## Security, privacy, and policy safeguards

- Do not use incentivized traffic with third-party advertising networks unless the provider's written policies explicitly permit the exact use case.
- Do not use ad-network rewarded inventory as a source of direct monetary rewards where the provider prohibits cash-equivalent incentives.
- Require independently verifiable sponsor evidence before approving eligible activity.
- Keep an audit trail for administrative decisions and reward accounting.
- Apply least-privilege database permissions and server-side authorization for privileged actions.
- Protect member and sponsor personal information; collect only what is necessary and publish an appropriate privacy notice before launch.
- Never promise fixed or guaranteed earnings.
- Have sponsor agreements, payment operations, tax obligations, consumer disclosures, privacy practices, and applicable legal requirements reviewed by qualified adults and professionals before real-money operations.

## Repository structure

- `index.html` — main website
- `app.js` — client application logic
- `styles.css` and `royal-blue.css` — interface styling
- `sponsor-proposal.html` — sponsor proposal page
- `supabase/` — database schema and migration scripts

## Deployment

The public site is hosted with GitHub Pages:

https://adperks.github.io/AdPerks/

Database migration files in `supabase/` must be reviewed and applied to the intended Supabase project separately. A successful GitHub Pages deployment does not apply database migrations or verify live database state.

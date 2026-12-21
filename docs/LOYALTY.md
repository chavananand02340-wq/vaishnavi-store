# Reward points

Customers collect points on their **mobile number**. Email is optional: it gets
the order receipt, the "you earned points" email, the code to use points, and
(only if the customer ticks it) offer emails.

## Switch it on

1. Run `supabase/setup/38_loyalty.sql` (or the small pieces 7a…), then deploy.
2. Owner panel → **Shop settings → Reward points** → switch on.
3. Set the rules (defaults below) and add rewards like "1 kg Shakkar free – 500 points".

| Setting | Default | Meaning |
| --- | --- | --- |
| Points for every ₹100 | 3 | ₹1,000 shopping = 30 points |
| Use points in steps of | 100 | |
| Each step is worth | ₹25 | 100 points = ₹25 off (≈0.75% back) |
| Use from | 100 points | |
| Points pay at most | 20% of a bill | |
| Expire after no purchase | 12 months | 0 = never |
| Website / counter / udhaar payments earn | on | |

## When points are given

- **Website**: online orders when paid; cash on delivery when delivered. Delivery fee earns nothing.
- **Counter**: on save. On an udhaar bill only the part paid now earns; the rest earns when the customer pays it in Udhaar khata.
- Cancelled order, bill or udhaar payment takes the points back (and gives back points that were used on it).

## Using points

- **Website checkout**: "Use my reward points" → code by email → pick ₹ off or a reward. It becomes a one-time coupon valid for 2 hours.
- **Counter**: type the mobile number → "Use points". Staff need the 6-digit code the customer gets by email. The owner can use points without a code (for customers with no email).
- Points held on an unsaved counter bill come back after 6 hours (website: 2 hours).

## Owner tools

Owner panel → **Reward points**: customers, balances, history, give/take points (with a reason, kept in the log), edit email, and download the list of customers who said yes to offer emails (CSV).

## Limits

- Emails go through Resend: the free plan sends 100 a day, shared with order emails.
- Offer emails are not sent from the site: download the list and send from your email tool.
- A counter bill saved offline with points: if it syncs more than 6 hours later, those points go back to the customer.

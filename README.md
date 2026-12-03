# Daily Budget

A budgeting app for your phone that tells you how much you can spend today on each part of your life, such as groceries or eating out.

I built it because most budgeting apps only show where money has already gone. I wanted one that looks forward.

## What it does

- You set a monthly amount for each spending category.
- It connects to your bank and pulls in each payment automatically.
- For each category it divides what's left by the days left, so the number to watch is "what can I spend today".
- When a payment comes in, your phone shows a pop-up with a best guess of its category. One tap files it.
- On payday it suggests a split: saving, giving, personal growth, bills, and what's free to spend.
- Anything deleted can be restored, and balances are checked against the bank so mistakes show up.

## What goes wrong without it

Overspending only shows at the end of the month, too late to adjust. And without automatic bank import, people stop logging payments within weeks.

## How it's built

- Next.js and React, installable on a phone
- Postgres (Neon) with Drizzle; money stored as whole pence, never decimals
- Monzo bank connection with a daily sync and instant updates
- Push notifications, with category guesses from the Claude API
- Unit tests for the budget maths, plus tests against a test database

## How to run it

```bash
npm install
cp .env.local.example .env.local   # add database, sign-in and Monzo details
npm run dev                        # http://localhost:3000
```

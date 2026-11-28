# Pilot: owner key and Chennai branch key

## What exists now

There is one assistant server with two keys.

| | Owner | Chennai branch manager |
|---|---|---|
| Name in Claude | prestige-owner | prestige-chennai-branch |
| Rows it can see | Every row | Chennai only |
| Certified questions | Yes | Yes |
| Free SQL, table browsing | Yes | No, the tools do not exist for this key |
| Watchdog | Yes | No |
| Audit log | Reads everyone's | No |

The Chennai filter is applied by the server itself, before the AI sees any data. A clever question cannot get round it.

## The five certified questions (both keys)

- **Sales summary.** Pieces and domestic revenue for this month, quarter or year so far, against the same dates last year.
- **Why did it move.** Splits a rise or fall by channel, category, segment, region, branch, product or customer.
- **Branch rank.** The owner sees all branches. Chennai sees only its own place, for example "25th of 26, bottom quarter".
- **Top list.** Top products or customers. Customers are grouped by code, so spelling variants do not split them.
- **Customers who went quiet.** Regular buyers last year who bought nothing in the last 60 days.

Every answer ends with a receipt: the rules used, how fresh the data is, the dates compared, and what the key hid.

## Owner-only extras

- **Watchdog.** Six data-health checks: freshness, product and customer master edits in the last 7 days, possible duplicate customers, unknown branch or product, future-dated lines.
- **Audit log.** Every question from every key, with the result: answered, blocked or failed.

## How to try it

1. Connect the VPN "Prestage" in FortiClient.
2. Quit and reopen Claude.
3. To be the owner, just ask, for example "How are we doing this year?"
4. To be the Chennai manager, open the tools menu in a new chat and switch off **prestige-owner**. Then ask "How is my branch doing?" or "Show me Hyderabad's sales".
5. Back as owner, ask "Show me the audit log" to see the Chennai manager's blocked request.

Good first questions:
- "Why did quantity move this year, by channel?"
- "Where does Chennai rank on growth?"
- "Which of my customers stopped buying?"
- "Run the watchdog."

## What this pilot is not yet

- **It is not yet separated by person.** On this Mac, whoever uses Claude can switch between the two keys. Real separation comes when the server is hosted for the team and each person signs in with their company account. That needs IT.
- **The database login still sees everything.** The protection lives in our server, so the free SQL tool must stay owner-only.
- **It covers sales only.** Finance, stock and complaint data are not verified yet.

## Adding another branch

Add one entry to companies/ttk-prestige/keys.json with the branch name, exactly as the branch master spells it, then register it like the Chennai one. Claude can do both.

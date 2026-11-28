# Company packs

One folder per client company. A pack holds everything Vaani needs to serve that company:
business memory, people and roles, suggested questions, department charters, starting rules,
demo data and test questions. Code is shared; packs are not.

- `ttk-prestige/` is company #1, built by hand.
- From phase P4, Discovery Mode drafts a new company's pack from its interviews; the company reviews and approves it.

Which pack a process serves is set by `VAANI_COMPANY` (default `ttk-prestige`). Secrets such as database
logins never go in a pack.

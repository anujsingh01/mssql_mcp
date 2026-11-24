# Voice app plan

## What we agreed

People talk to the numbers. Nobody has to type.

- **A phone app and a laptop app.** Both are built once, from one shared code base, and installed like any other app.
- **All the security lives on a company server behind the apps.** The apps are only the front door.

## How it fits together

```
Phone app / Laptop app   ->   Company server              ->   Bi_Data database
(microphone, screen)          - Microsoft work sign-in          (read only)
                              - each person's key
                              - certified questions
                              - AI and voice-to-text
                              - audit log
```

## The security rules

1. People sign in with their Microsoft work account and phone approval. When someone leaves, their access stops that day.
2. The server decides what each person sees: finance sees finance, Chennai sees Chennai. The phone cannot change this.
3. No database password is ever inside an app.
4. Every connection is encrypted.
5. IT can wipe the app from a lost phone with Microsoft Intune.
6. Face ID or a fingerprint opens the app.
7. Voice becomes text and the recording is not kept.
8. Every question is written to the audit log.

## What already exists

- The key system: owner, Chennai branch and finance keys, with certified questions, receipts and the audit log. It is tested on live data.
- The Finance Desk voice screen. It is the first version of the app's screen.

## What we need from IT

- **A server inside the company network.** It must be able to reach the database, and it will run our key server.
- **Microsoft sign-in set up for the app.** This needs an app registration in Microsoft Entra ID.
- **Intune** for phones, if the company already uses it.
- **An account for the AI service.** It will use the company's Claude account or API key.
- **Developer accounts** for the Apple App Store and Google Play, or private company distribution instead.

## Order of work

1. Move the key server onto the company server, with Microsoft sign-in.
2. Turn the Finance Desk into the laptop app and test it with the head of finance.
3. Make the phone app from the same build.
4. Add more people: branch managers, the sales head and the rest.

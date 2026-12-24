# MailPilot

**Every e-mail becomes a checked case, with nothing typed twice.** MailPilot reads
incoming e-mails and their attachments, extracts the expected fields with their source,
checks them, asks the sender for whatever is missing, and hands the decision to a person
as soon as there is a doubt.

[Lire en français](README.md)

![On first launch, MailPilot offers two steps and an optional trial: choose the AI engine, see examples, connect a mailbox](docs/media/getting-started.png)

## What it does

The reference journey is supplier onboarding; fourteen journeys ship in a catalogue
(invoices, expense claims, insurance claims, job applications…).

1. **Receive.** An IMAP, Gmail or Microsoft 365 mailbox is polled every five minutes.
   A reply joins the case that is already open, never a new one. A mailbox may open
   several case types: the AI engine chooses, and when it is not sure enough, a person
   chooses before anything is read.
2. **Read.** The AI engine you choose extracts the fields of the case type. Each value
   keeps where it came from: e-mail or attachment, page, excerpt, confidence.
3. **Check.** Deterministic rules (IBAN, company number, consistency between fields)
   run before the model. A failing check stops the case in the work queue.
4. **Exchange.** When something is missing, MailPilot asks the sender and completes
   the case when the answer arrives. A first e-mail unrelated to the case type is filed
   as off topic; at the fifth e-mail received with no human decision, MailPilot stops
   replying and hands the conversation to a person.
5. **Deliver.** The case fills your Word, Excel and PowerPoint templates, and reaches
   your other tools through signed connectors.

Everything is recorded in an activity log, and an administrator decides who sees, who
corrects and who decides (34 permissions, custom roles). Accounts are created by
invitation, or with a provisional password to change at first sign-in.

| Case page | Roles and permissions |
|---|---|
| ![Case page](docs/media/case-english.png) | ![Permissions of a role](docs/media/roles.png) |

The interface is available in French and in English, chosen by each user. The
documentation under `docs/` is in French.

## Try it

You need Docker with Compose 2.24 or later. Download `docker-compose.yml` from the
[latest release](https://github.com/ClemNTTS/MailPilot/releases/latest), then, in its
folder:

```bash
docker compose up -d
```

Then open <http://localhost:3000>. Everything else happens on screen: create your
account, choose the AI engine, load five sample cases with one button, connect your
mailbox.

Without an AI engine MailPilot processes none of your e-mails, and says so in a banner.
The examples need neither engine nor key: the “See the examples without AI” button has
them read by fixed rules written for these six e-mails.

HTTPS, local model, backup, upgrade and limits:
[docs/installation.md](docs/installation.md) (French).

## Architecture

```text
Browser ── Next.js ─────┐
                        ├── FastAPI ── PostgreSQL + pgvector
IMAP / SMTP / OAuth ────┘      │
                               ├── Redis ── Celery worker and scheduler
                               ├── MinIO or S3 storage
                               ├── AI engine: hosted service or local Ollama
                               └── ClamAV (optional)
```

| Part | Technologies |
|---|---|
| Server | Python 3.12, FastAPI, SQLAlchemy, Alembic, Celery |
| Interface | Next.js 15, React 19, Tailwind 4, TanStack Query, shadcn/ui |
| Data | PostgreSQL 16 with pgvector, Redis, S3 storage |
| Delivery | two published images, a single Compose file, secrets generated on first start |

## Technical choices

- **A modular monolith.** The API and the workers share models and services; long
  work leaves the HTTP requests. One deployment to understand.
- **Rules before the model.** An IBAN is checked by arithmetic. The model proposes,
  validators decide, and its JSON output is validated before it is stored.
- **A persistent pipeline.** Each step has its idempotency key and is retried on its
  own, without replaying the ones before it.
- **Received content is never an instruction.** The text of an e-mail reaches the
  model as delimited data; an injection attempt is flagged.
- **Measured quality.** Extraction is evaluated on annotated cases, and CI enforces a
  floor. On the supplier journey, local `qwen2.5:7b` reaches an F1 of 98.3%;
  `qwen2.5:3b` drops to 65.4% and wrongly accepts 26.8% of values. Method and
  figures: [docs/evaluation.md](docs/evaluation.md).
- **French as the source language.** Screens are translated through message files;
  the server's sentences are translated in the interface, without changing the API.
  Details and limits: [docs/traduction.md](docs/traduction.md).

Three design decisions, with what was set aside and what each costs:
[docs/adr/](docs/adr/README.md) (French).

## Quality

- 1,291 server tests, run on SQLite then all of them on PostgreSQL; 233 interface unit
  tests; 21 Playwright scenarios, one of them the first launch of a fresh install. These
  figures come from:

  ```bash
  uv run --directory backend --extra dev pytest --collect-only -q | tail -1
  cd frontend && npm test
  npx playwright test --list && npx playwright test --list --config playwright.first-run.config.ts
  ```
- CI also runs static analysis, a dependency audit, and a full install from the
  published Compose file alone: first account, examples, then backup, removal of every
  volume, and a restore compared with the original.

Commands and conventions: [docs/developpement.md](docs/developpement.md).

## Limits

- **One organisation per install.** Data is partitioned by organisation in the code
  and in the tests, but no screen creates a second organisation.
- **Without an AI engine, only the examples are read**, by fixed rules that can read
  nothing else. What you see then shows the workflow, not how well a model reads your
  own mail.
- **Measured for one user, not under load.** On 50,000 cases the dashboard answers in
  0.8 s and the lists in under 0.2 s ([docs/performance.md](docs/performance.md));
  concurrent calls are not measured.
- **The AI’s choice of type is not measured.** On a mailbox with several types it is
  tested with a simulated engine, not evaluated on annotated cases like extraction.
- **Only Gmail and Mailpit are verified end to end.** Microsoft 365 is implemented,
  not proven on a real tenant.

## Licence

MailPilot is released under the [MIT licence](LICENSE).

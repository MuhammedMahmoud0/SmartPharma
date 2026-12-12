# SmartPharma Backend Documentation

This directory documents the behavior of the SmartPharma backend as it exists
in the repository. The design plan in
[../.agents/plans/authentication.md](../.agents/plans/authentication.md) is
design history; the runtime contract is the code and the documents below.

Start with the repository [README](../README.md) for setup and the endpoint
summary.

| Document                                          | Use it for                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------- |
| [Architecture](architecture.md)                   | Layers, request lifecycle, modules, transactions, observability      |
| [Authentication](authentication.md)               | Register, login, refresh rotation, cookies, OTP, Google, sessions    |
| [Authorization](authorization.md)                 | Global roles, pharmacy roles, role gates, last-owner protection      |
| [Multi-tenancy](multi-tenancy.md)                 | `X-Pharmacy-Id`, membership resolution, isolation, tenant lifecycle  |
| [Security](security.md)                           | Passwords, tokens, cookies, CORS, rate limits, logging, audit, risks |
| [Pharmacies](pharmacies.md)                       | Onboarding, statuses, slug rules, resubmit, admin review             |
| [Invitations and members](invitations-members.md) | Invitation tokens, acceptance, member lifecycle, inviter revocation  |
| [Database](database/README.md)                    | Tables, enums, constraints, indexes, migrations, DBML generation     |
| [API reference](api-reference.md)                 | Every route, request body, response shape, status and error codes    |
| [Testing](testing.md)                             | Test database setup, file coverage, rate-limit and concurrency tests |
| [Development](development.md)                     | Local setup, scripts, seed data, Kulala, troubleshooting             |
| [Decisions](decisions.md)                         | Recorded decisions and their consequences                            |
| [Known limitations](known-limitations.md)         | Verified gaps, residual risks, and deferred work                     |

Generated database snapshot:
[database/schema.dbml](database/schema.dbml). It is produced by
`pnpm docs:db`; do not edit it by hand.

All links in this documentation are relative so the repository can be read
offline.

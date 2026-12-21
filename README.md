# vid-tube

YouTube-style backend: Express 5, strict TypeScript, PostgreSQL through Prisma 7.

## Setup

Needs Node 24 or newer, and Docker (or your own PostgreSQL).

```bash
npm ci
cp .env.sample .env        # fill in the token secrets and Cloudinary keys
docker compose up -d       # PostgreSQL on localhost:5432
npm run db:generate        # writes the Prisma client to src/generated/
npm run db:deploy          # applies prisma/migrations
npm run dev
```

Check it with `curl http://localhost:8000/api/v1/healthcheck`.

Keep Prisma pinned to 7.10.1 and use the `db:*` scripts. If dependencies are not installed, `npx prisma` downloads Prisma 8, which has different commands.

## Scripts

| Script | What it does |
|---|---|
| `dev` | Run from source and restart on changes |
| `build`, `start` | Compile to `dist/`, then run it |
| `typecheck`, `lint`, `format:check`, `test` | Static checks and unit tests |
| `smoke` | HTTP test of every route against a running server (uploads real files to Cloudinary) |
| `db:generate`, `db:migrate`, `db:deploy`, `db:studio` | Prisma client, new migration, apply migrations, data browser |

## Data model

`prisma/schema.prisma` is the source of truth. It translates `diagrams/schema/`. `diagrams/new_schema/` is a later design (channels, video visibility) that is not implemented.

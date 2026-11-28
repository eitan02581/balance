/** One-off, additive: columns + tables for splitting expenses. Safe to re-run.  npx tsx scripts/migrate-splits.ts [DATABASE_URL env name] */
import nextEnv from "@next/env"
nextEnv.loadEnvConfig(process.cwd())
import { neon } from "@neondatabase/serverless"

const STATEMENTS = [
  `alter table transactions add column if not exists charged_amount numeric(14,2)`,
  `alter table transactions add column if not exists shared_ratio numeric(9,6) not null default 0`,
  `alter table transactions add column if not exists split_group_id integer`,
  `create index if not exists tx_split_group_idx on transactions (split_group_id)`,
  `create table if not exists people (id serial primary key, name text not null unique, created_at timestamptz not null default now())`,
  `create table if not exists split_groups (id serial primary key, name text not null, note text, my_ratio numeric(9,6) not null default 0.5, created_at timestamptz not null default now())`,
  `create table if not exists split_group_members (group_id integer not null references split_groups(id) on delete cascade, person_id integer not null references people(id) on delete cascade, primary key (group_id, person_id))`,
  `create table if not exists transaction_shares (transaction_id text not null references transactions(id) on delete cascade, person_id integer not null references people(id) on delete cascade, ratio numeric(9,6) not null, primary key (transaction_id, person_id))`,
  `create table if not exists settlements (id serial primary key, person_id integer not null references people(id) on delete cascade, group_id integer references split_groups(id) on delete set null, amount numeric(14,2) not null, date text not null, transaction_id text unique, note text, created_at timestamptz not null default now())`,
]

async function main() {
  const envName = process.argv[2] ?? "DATABASE_URL"
  const url = process.env[envName]
  if (!url) throw new Error(`${envName} is not set`)
  const sql = neon(url)
  console.log("db:", new URL(url).pathname.slice(1))
  for (const s of STATEMENTS) await sql.query(s)
  console.log("ok:", STATEMENTS.length, "statements")
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})

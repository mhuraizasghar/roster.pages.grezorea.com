import argparse
import os
import sys
from pathlib import Path

import psycopg2
from dotenv import load_dotenv

# Load environment variables from .env
load_dotenv()

# Fetch variables
DATABASE_URL = os.getenv("DATABASE_URL")
SCHEMA_PATH = Path(__file__).parent / "supabase" / "migrations" / "001_eval_schema.sql"


def get_connection():
    """Create a PostgreSQL connection to Supabase using DATABASE_URL."""
    if not DATABASE_URL or "[YOUR-DATABASE-PASSWORD]" in DATABASE_URL:
        raise RuntimeError(
            "DATABASE_URL is missing or still uses [YOUR-DATABASE-PASSWORD]. "
            "Set your Supabase database password in .env first."
        )
    return psycopg2.connect(DATABASE_URL)


def check_connection():
    """Verify database connectivity and print server version."""
    conn = get_connection()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT current_database(), current_user, version();")
            db, user, ver = cur.fetchone()
            print(f"Connected to database='{db}' as user='{user}'")
            print(f"PostgreSQL: {ver}")
    finally:
        conn.close()


def run_migration():
    """Apply supabase/migrations/001_eval_schema.sql to the connected database."""
    if not SCHEMA_PATH.exists():
        raise FileNotFoundError(f"Migration file not found: {SCHEMA_PATH}")
    sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn = get_connection()
    try:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute(sql)
        print(f"Successfully applied migration: {SCHEMA_PATH.name}")
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description="Roster Supabase PostgreSQL Utility")
    parser.add_argument("--check", action="store_true", help="Verify Supabase Postgres connection")
    parser.add_argument("--migrate", action="store_true", help="Apply SQL schema migration to Supabase")
    args = parser.parse_args()

    if not (args.check or args.migrate):
        args.check = True

    try:
        if args.check:
            check_connection()
        if args.migrate:
            run_migration()
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()

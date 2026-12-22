import type Database from 'better-sqlite3';
export function analyticsPath(file: string): string;
export function attachAnalytics(db: Database.Database, file: string): void;
export function splitAnalytics(db: Database.Database, file: string): void;
export function mergeAnalytics(db: Database.Database, source: string): void;

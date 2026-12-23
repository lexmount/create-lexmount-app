import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'dotenv';

// Use the project's credentials as a unit, even when the terminal is set up
// for a different deployment. Leave unrelated shell settings intact.
const file = new URL('../.env', import.meta.url);
if (!existsSync(file)) {
  throw new Error('Copy .env.example to .env and add your WebHops credentials.');
}
const project = parse(readFileSync(file));
const api = '{{API_BASE_URL}}';
if (
  project.LEXMOUNT_BASE_URL?.replace(/\/+$/, '') !== api ||
  !project.LEXMOUNT_API_KEY || project.LEXMOUNT_API_KEY === 'your_api_key_here' ||
  !project.LEXMOUNT_PROJECT_ID || project.LEXMOUNT_PROJECT_ID === 'your_project_id_here'
) {
  throw new Error(`Set a WebHops API key, project ID and LEXMOUNT_BASE_URL=${api} in .env.`);
}

process.env.LEXMOUNT_API_KEY = project.LEXMOUNT_API_KEY;
process.env.LEXMOUNT_PROJECT_ID = project.LEXMOUNT_PROJECT_ID;
process.env.LEXMOUNT_BASE_URL = api;
process.env.LEXMOUNT_WEBFETCH_BASE_URL = api;
process.env.LEXMOUNT_HOME_URL = '{{CONSOLE_URL}}';
if (project.LEXMOUNT_REGION) process.env.LEXMOUNT_REGION = project.LEXMOUNT_REGION;
else delete process.env.LEXMOUNT_REGION;

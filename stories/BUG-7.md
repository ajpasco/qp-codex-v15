# BUG-7 — Identify the homepage and readiness endpoint in the README
Severity: low
Category: prd
Visible: no
Product: no
Files: README.md
Status: backlog

## What

Tell readers that `/` opens the poll creation form and `/api/health` reports readiness through FastAPI.

## Test matrix

| Case | Kind | Expected |
| --- | --- | --- |
| Follow the README startup instructions | works | The described response at each URL agrees with the running app. |

## Notes

STR-1 review identified an incorrect sentence in README.md. The health route and deploy checks function as documented elsewhere. This is a documentation issue.

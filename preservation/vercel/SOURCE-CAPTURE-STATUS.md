# Source capture status — Vercel

Archived: 2026-12-15

## webdev-project-hub
The existing source remains in the GitHub repository `Ab2612Ab/webdev` on `main`. This archive branch also contains reference metadata for the existing production deployment and project.

## webdevdigital-studio
Vercel confirmed the latest deployment and exposed a single deployment source file at `src/index.html`. The file-content endpoint returned a truncated response (139,376 characters omitted), so a complete and trustworthy source copy could not be committed from that response. No shortened or partial HTML file has been saved as if it were complete.

The Vercel project, domain names, deployment IDs, status and deployment history are recorded in `vercel-projects-and-deployments.json`.

## Production safety
The existing production deployment remains unchanged. Archive-branch pushes triggered Vercel preview builds through the repository's existing Git integration; those previews are not production deployments.

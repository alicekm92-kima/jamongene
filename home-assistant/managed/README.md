# Git-managed configuration area

This directory is intentionally empty at initial setup. Add only configuration
that is explicitly moved to Git management after a review. UI-managed files
remain in `ui-managed/` as read-only snapshots and are never deployed.

When managed files are activated in Home Assistant, list their relative paths
in `../deploy/manifest.txt` before running the manual deployment workflow.

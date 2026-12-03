# Git-managed configuration area

This directory contains only reviewed Git-managed configuration.
`packages/dishwasher_esl.yaml` is included by HA as a package and replaces the
UI-owned automation with ID `1795333085265`. UI-managed files remain separate
and are never deployed.

List every deployable path in `../deploy/manifest.txt`. A merge to `main` then
deploys it through the self-hosted runner.

# TODO

## HyperFrames Studio

- [x] Make native HyperFrames Studio the desktop editor; route clip and source editing into native HyperFrames projects.
- [x] Implement the HyperFrames Catalog list and install adapters.
- [x] Keep HyperFrames' native agent workflow and remove the parallel OpenShorts edit prompt.
- [x] Apply the OpenShorts dark palette to the embedded Studio.
- [x] Install the desktop launcher/runtime under `D:\AppData\OpenShorts` and preserve the existing user data during migration.
- [x] Verify the D: installation, reopen a migrated HyperFrames project, load the catalog, and create a readable MP4 export in the installed Windows app.
- [x] Cover new video and selected clip range imports in focused dashboard tests.
- [ ] HyperFrames 0.10.84's built-in agent action prepares a prompt for an external agent; it does not call OpenShorts' configured provider. Revisit only if direct in-Studio provider calls become a requirement.

## General follow-up

- [ ] Migrate source metadata output to the database.
- [ ] Audit React effects for redundant state synchronization.

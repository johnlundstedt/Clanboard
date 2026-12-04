# Proposal

## Why

The five seeded demo members show initials because the reset leaves their photos empty, so the demo looks bare compared with a real household. Each member already has an image in the client's public assets, and the reset should give every member that image so the household feels lived-in after every reset.

## What Changes

- Each demo reset gives every seeded member their own avatar: Claire, Jamie, Brianna, William, and Frances each get the image named after them, served as a static asset from the demo site.
- A reset puts the seeded avatars back, replacing any photo a visitor uploaded or removed.
- The demo avatar images ship in every client build but are left out of the PWA's offline precache, so production installs never download them.

Out of scope: higher-resolution replacement images (the images can be swapped in place later without changing paths) and cleaning up visitor-uploaded photos that are orphaned in the demo storage bucket.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `demo-environment`: the seeded household gains a requirement that every seeded member has their own avatar after a reset. This capability is introduced by the `demo-environment-reset` change, which must be archived before this change is archived.

## Impact

- Server: `server/sql/demo-reset.sql` (members get avatar paths), the generated `server/src/db/demo-reset-sql.ts`, and `server/test/demo-reset.test.ts`.
- Client: `client/vite.config.js` (exclude `demo/**` from the service-worker precache); the images in `client/public/demo/avatars/` become tracked assets.
- No API, schema, or runtime code changes: avatars use the existing member photo field.

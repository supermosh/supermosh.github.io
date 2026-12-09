# Contributing

_This document is a WIP and contains random infos_

Uses [this fork](https://github.com/ninofiliu/mediabunny/) to support contrained baseline, to dev both:

```ps1
# once
git clone git@github.com:ninofiliu/mediabunny
cd mediabunny
pnpm install
./scripts/build.ps1
cd ..
git clone git@github.com:supermosh/supermosh.github.io
cd supermosh.github.io
pnpm install # expects mediabunny to be in a neighbor folder

# on fork code update, in the mediabunny folder, while supermosh vite is running
npx tsc -p src # the whole build script shouldn't be required
```

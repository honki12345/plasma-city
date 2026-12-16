---
title: "Find and Import Packs from a Registry"
description: Add a pack registry and import packs from it.
---

A pack registry is a discovery catalog (a `registry.toml`) for finding packs
to import (the model lives in
[Understanding Packs](/guides/understanding-packs#registries-handles-and-sources)).

**Plasma City configures no registry by default.** A fresh install never
fetches a catalog on its own. Add the registry you want to use first:

```bash
pc pack registry add main https://example.com/my-packs/registry.toml
pc pack registry refresh main
```

Search and inspect entries:

```bash
pc pack registry search <term>
pc pack registry show main:<pack>
```

When you decide to use a pack, prefer the import command printed by
`pc pack registry show`. It writes the durable `source` URL and selected
`version`; it does not write the local registry handle into `pack.toml`.

## Upstream Gas City packs

The upstream Gas City project publishes its packs in the
`gastownhall/gascity-packs` repository. Plasma City does not bundle or
pre-configure them. If you choose to use one, add its registry or import its
source explicitly; nothing is downloaded until you run the command yourself.

# Dashboard panel host resources

The administrative dashboard reads the VPS summary from the existing authenticated
system stats endpoint. No new public endpoint, agent, or Docker socket is required.

- CPU count and model come from the guest OS. Defaults reported by the hypervisor
  may be generic. CPU frequency is the rounded average of the positive MHz
  values reported by the OS, not the advertised or turbo frequency. It is
  omitted when the VPS does not expose a reading. RAM usage is total minus available from Linux procfs.
- Swap is read from Linux procfs. Missing counters are shown as unavailable, not zero.
- Disk usage and size are for the filesystem backing the backend container's root. On a
  dedicated Docker data disk, this is **not** necessarily the VPS system disk.
- Host OS branding and a friendly server name are optional. Without a host OS
  mount, UI shows the kernel name/version, never the container's distro.

Optional Compose override (under the existing backend service):

```yaml
services:
  remnawave:
    environment:
      RWX_PANEL_SERVER_LABEL: 'Play2Go · Швеция'
    volumes:
      - /etc/os-release:/run/remnawave-host/os-release:ro
```

Only `PRETTY_NAME` is read from this file; never mount the entire host filesystem or
pass anything sensitive in the display label.

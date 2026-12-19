# Module configuration schemas

To add a settings form for a NixOS module, put a JSON file with the same basename next to its
`.nix` file. The JSON object maps option names to field definitions. For example,
[openssh.json](../nix/modules/openssh.json) describes the form for
[openssh.nix](../nix/modules/openssh.nix), which declares the options under `mod-openssh`.

## OpenSSH fields

| Schema key | Type | Widget | Default | What it configures |
| --- | --- | --- | --- | --- |
| `enable` | `bool` | `checkbox` | `true` | Toggles the OpenSSH service. |
| `openFirewall` | `bool` | `checkbox` | `false` | Opens the SSH port in the firewall when enabled. |
| `port` | `port` | `number-random` | `22` | Sets the listening port. The numeric input has bounds of 1–65535 and a Randomize button. |
| `listenAddresses` | `list` of `singleLineString` | `string-list` | `[]` | Lets you enter the addresses OpenSSH listens on. |
| `allowUsers` | `list` of `string` | `user-list` | `[]` | Lets you select inventory users for the SSH allowlist. An empty list leaves the module's `AllowUsers` setting unset. |
| `allowTcpForwarding` | `bool` | `checkbox` | `false` | Controls TCP and Unix socket forwarding. |
| `allowAgentForwarding` | `bool` | `checkbox` | `false` | Controls SSH agent forwarding. |
| `internalSftpUsers` | `attrs` of objects | `json` | `{}` | Maps usernames to SFTP options. Each entry requires an `address` string. The current form has no structured editor for this widget. Set the object in inventory JSON. |

## Field properties and widgets

| Property | How to use it |
| --- | --- |
| `type` | Describes the value, such as `bool`, `port`, `list`, or `attrs`. |
| `widget` | Chooses the form control. For example, `port` uses `number-random` for a numeric input with a Randomize button. |
| `label` | Sets the display name. The `port` field appears as **SSH Port**. |
| `default` | Describes the starting value, such as `22` for `port`. Keep it aligned with the Nix option default. |
| `defaultFrom` | Uses another option's configured value or its schema default. For example, `dhcpcd.enable` follows `useDHCP` until explicitly set. |
| `min`, `max` | Set numeric input bounds, as on `port`. |
| `itemType` | Describes each list item or attribute value. Use a type name for simple values or an object with `type` and `fields` to describe a structure. |
| `values` | Lists the choices for a `select` widget. |

| Other widget | What it renders |
| --- | --- |
| `text` | A single-line text input. |
| `number` | A numeric input. |
| `select` | A dropdown populated from `values`. |
| `firewall-ports` | An editable table of firewall rules. See `itemType.fields` in [firewall.json](../nix/modules/net/firewall.json). |

## From the form to inventory

The `port` entry in `openssh.json` defines the **SSH Port** field.

```json
{
  "port": {
    "type": "port",
    "widget": "number-random",
    "label": "SSH Port",
    "default": 22,
    "min": 1,
    "max": 65535
  }
}
```

In a [template](templates.md) or [machine](machines.md), enable the module and open its settings.
If you set **SSH Port** to `2222`, Nixson saves the value under the module's namespace in the
inventory file. The relevant part of that file looks like this.

```json
{
  "mod-openssh": {
    "port": 2222
  }
}
```

The schema can use either `port` or the full key `mod-openssh.port`. Dotted keys inside the
namespace become nested objects. The NixOS module declares the option types, defaults, and
validation. When Nix builds the system, `openssh.nix` uses `mod-openssh.port` to set
`services.openssh.ports`.

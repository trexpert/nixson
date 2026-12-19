{ config, lib, options, ... }:

let
  cfg = config.mod-vlan;
  vlanInterface = "vlan${toString cfg.id}";
  openSshFirewall = options ? mod-openssh
    && config.mod-openssh.enable
    && config.mod-openssh.openFirewall;
in
{
  options.mod-vlan = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
    };

    id = lib.mkOption {
      type = lib.types.ints.between 1 4094;
      default = 99;
      description = "VLAN ID; the virtual interface is named vlan<ID>.";
    };

    interface = lib.mkOption {
      type = lib.types.str;
      default = "eno1";
      description = "Parent network interface.";
    };
  };

  config = lib.mkIf cfg.enable {
    networking.useDHCP = false;
    networking.vlans.${vlanInterface} = {
      inherit (cfg) id interface;
    };
    networking.interfaces.${cfg.interface}.useDHCP = false;
    networking.interfaces.${vlanInterface}.useDHCP = true;
    networking.firewall.interfaces.${vlanInterface}.allowedTCPPorts =
      lib.optional openSshFirewall config.mod-openssh.port;
  };
}

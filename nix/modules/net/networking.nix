{ config, lib, ... }:

let
  cfg = config.mod-networking;
  staticIPv4 = cfg.ipv4 != null;
in
{
  options.mod-networking = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether to configure networking.";
    };

    useDHCP = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether to obtain network configuration using DHCP.";
    };

    dhcpcd.enable = lib.mkOption {
      type = lib.types.bool;
      default = cfg.useDHCP;
      description = "Whether to enable the dhcpcd daemon.";
    };

    dhcpcd.setHostname = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Whether dhcpcd may set the hostname from DHCP.";
    };

    interface = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "enp1s0";
      description = "Interface to configure. Required for a static IPv4 address.";
    };

    ipv4 = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "192.0.2.10";
      description = "Static IPv4 address.";
    };

    prefixLength = lib.mkOption {
      type = lib.types.ints.between 0 32;
      default = 24;
      example = 24;
      description = "Prefix length for the static IPv4 address.";
    };

    gateway = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "192.0.2.1";
      description = "Default IPv4 gateway.";
    };

    nameservers = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "DNS server addresses.";
    };

    search = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      example = [ "example.org" ];
      description = "DNS search domains.";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = !staticIPv4 || cfg.interface != null;
        message = "mod-networking.interface is required when mod-networking.ipv4 is set";
      }
      {
        assertion = cfg.gateway == null || staticIPv4;
        message = "mod-networking.ipv4 is required when mod-networking.gateway is set";
      }
    ];

    networking = {
      useDHCP = cfg.useDHCP;
      nameservers = cfg.nameservers;
      search = cfg.search;

      dhcpcd = {
        inherit (cfg.dhcpcd) enable setHostname;
      };
    }
    // lib.optionalAttrs (cfg.interface != null) {
      interfaces.${cfg.interface} = {
        useDHCP = cfg.useDHCP;
        ipv4.addresses = lib.optional staticIPv4 {
          address = cfg.ipv4;
          inherit (cfg) prefixLength;
        };
      };
    }
    // lib.optionalAttrs (cfg.gateway != null) {
      defaultGateway = {
        address = cfg.gateway;
        inherit (cfg) interface;
      };
    };
  };
}

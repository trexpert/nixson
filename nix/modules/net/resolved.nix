{ config, lib, ... }:

let
  cfg = config.mod-resolved;
  gateway = config.mod-networking.gateway or null;
  delegateMatches = map (builtins.match "([^;]+);([^:]*):(.+)") cfg.dnsDelegates;
  validDelegates = builtins.all (match: match != null) delegateMatches;
  delegatesHaveDNS =
    builtins.all (match: match == null || builtins.elemAt match 1 != "") delegateMatches
    || gateway != null;

  mkDelegate = match:
    let
      configuredDNS = builtins.elemAt match 1;
      domains = lib.filter (domain: domain != "") (lib.splitString "," (builtins.elemAt match 2));
    in
    {
      name = builtins.elemAt match 0;
      value = {
        Delegate = {
          DNS = if configuredDNS == "" then gateway else configuredDNS;
          Domains = domains;
          DefaultRoute = false;
        };
      };
    };
in
{
  imports = [ ../resolved.nix ];

  options.mod-resolved = {
    settings.Resolve.DNSOverTLS = lib.mkOption {
      type = lib.types.enum [ "false" "true" "opportunistic" ];
      default = "false";
      description = "DNS-over-TLS operating mode.";
    };

    settings.Resolve.Domain = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Search and route-only domains used by systemd-resolved.";
    };

    dnsDelegates = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      example = [ "no_lan;10.0.10.1:no.lan,test.lan" ];
      description = "DNS delegates in name;DNS:domain1,domain2 format. An empty DNS uses the networking gateway.";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = validDelegates;
        message = "mod-resolved.dnsDelegates entries must use name;DNS:domain1,domain2 syntax";
      }
      {
        assertion = delegatesHaveDNS;
        message = "mod-networking.gateway is required when a DNS delegate omits its DNS server";
      }
    ];

    services.resolved = {
      settings.Resolve = {
        inherit (cfg.settings.Resolve) DNSOverTLS;
        Domains = cfg.settings.Resolve.Domain;
      };
      dnsDelegates = lib.mkIf (validDelegates && delegatesHaveDNS) (
        builtins.listToAttrs (map mkDelegate delegateMatches)
      );
    };
  };
}

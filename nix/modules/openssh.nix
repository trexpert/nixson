{ config, lib, ... }:

let
  cfg = config.mod-openssh;

  mkSftpMatch = username: userCfg: ''
    Match User ${username} Address ${userCfg.address}
      ForceCommand internal-sftp
      DisableForwarding yes
      PermitTTY no
      PermitUserRC no
  '';
in
{
  # Import order relative to mod-harden is not significant: NixOS module
  # declarations and definitions are merged. Both modules must be imported,
  # and conflicting definitions use the usual module priority rules.
  # DEFAULT FOR OPTIONS
  options = {
    mod-openssh = {
      enable = lib.mkOption {
        type = lib.types.bool;
        default = true;
      };

      openFirewall = lib.mkOption {
        type = lib.types.bool;
        default = false;
      };

      port = lib.mkOption {
        type = lib.types.port;
        default = 22;
      };

      listenAddresses = lib.mkOption {
        type = lib.types.listOf lib.types.singleLineStr;
        default = [ ];
        example = [
          "192.168.1.10"
          "10.0.0.1"
        ];
      };

      allowUsers = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [ ];
      };

      allowTcpForwarding = lib.mkOption {
        type = lib.types.bool;
        default = false;
      };

      allowAgentForwarding = lib.mkOption {
        type = lib.types.bool;
        default = false;
      };

      internalSftpUsers = lib.mkOption {
        default = {};

        type = lib.types.attrsOf (
          lib.types.submodule {
            options.address = lib.mkOption {
              type = lib.types.singleLineStr;
            };
          }
        );
      };
    };
  };

  # CONFIGURATION
  config = {
    services.openssh = {
      enable = cfg.enable;
      openFirewall = cfg.openFirewall;
      ports = [ cfg.port ];

      listenAddresses = map
        (addr: {
          inherit addr;
          port = cfg.port;
        })
        cfg.listenAddresses;

      hostKeys = [
        {
          type = "ed25519";
          path = "/etc/ssh/ssh_host_ed25519_key";
        }
      ];

      sftpServerExecutable = "internal-sftp";

      authorizedKeysInHomedir = false;

      settings = {
        #
        # Authentication / access
        #
        PubkeyAuthentication = true;
        PasswordAuthentication = false;
        AuthenticationMethods = "publickey";
        KbdInteractiveAuthentication = false;
        PermitEmptyPasswords = false;
        PermitRootLogin = "no";

        UsePAM = true;
        StrictModes = true;
        IgnoreRhosts = true;
        HostbasedAuthentication = false;
        PermitUserEnvironment = false;
        PermitUserRC = false;

        #
        # Network features
        #
        X11Forwarding = false;
        AllowTcpForwarding = cfg.allowTcpForwarding;
        AllowAgentForwarding = cfg.allowAgentForwarding;
        AllowStreamLocalForwarding = cfg.allowTcpForwarding;
        GatewayPorts = "no";
        PermitTunnel = false;

        #
        # Limits / timeouts / logging
        #
        ClientAliveInterval = 300;
        ClientAliveCountMax = 2;
        MaxAuthTries = 3;
        MaxSessions = 5;
        MaxStartups = "3:50:10";
        LoginGraceTime = 30;

        UseDns = false;
        LogLevel = "VERBOSE";

        #
        # AllowUsers is omitted completely when no allowlist is configured.
        #
        AllowUsers =
          if cfg.allowUsers == [ ]
          then null
          else cfg.allowUsers;
      };

      extraConfig =
        lib.concatStringsSep "\n"
          (lib.mapAttrsToList mkSftpMatch cfg.internalSftpUsers);
    };
  };
}

{ config, pkgs, lib, ...}:

let
 cfg = config.mod-nix;
in
{
  options.mod-nix = {
    trustedUsers = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ "nixson" ];
      description = "Users tr   usted by the Nix daemon.";
    };
  };

  config = {
    system.stateVersion = "26.11";

    nix.settings = {
      # Do not allow arbitrary users to configure binary cache keys etc.
      trusted-users = cfg.trustedUsers;

      # Avoid accepting unsigned paths.
      require-sigs = true;

      # Sandbox builds.
      sandbox = true;

      experimental-features = [
        "nix-command"
        "flakes"
      ];

      auto-optimise-store = true;

      # Do not expose nix evaluation functionality through daemon
      # experimental features unless deliberately enabled elsewhere.
    };

    ##########################################################################
    # Garbage collection
    ##########################################################################

    nix.gc = {
      automatic = true;
      dates = "weekly";
      options = "--delete-older-than 14d";
    };
  };
}


{
  description = "My NixOS configurations";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    nixos-hardware.url = "github:NixOS/nixos-hardware/master";

    disko = {
        url = "github:nix-community/disko";
        inputs.nixpkgs.follows = "nixpkgs";
    };

    sops-nix = {
      url = "github:Mic92/sops-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { self, nixpkgs, nixos-hardware, disko, sops-nix, ... }:

    let
      machinesDir = ./inventory/machines;

      machineFiles =
        builtins.filter
          (name: builtins.match ".*\\.json" name != null)
          (builtins.attrNames (builtins.readDir machinesDir));

      mkMachine = fileName:
        let
          machineName =
            builtins.replaceStrings [ ".json" ] [ "" ] fileName;

          machine =
            builtins.fromJSON
              (builtins.readFile (machinesDir + "/${fileName}"));

          hardwareConfig =
            ./hosts/hardware + "/${machineName}.nix";

          resolvedHardwareConfig =
            if builtins.pathExists hardwareConfig
            then hardwareConfig
            else ./hosts/hardware/fallback.nix;
        in
        {
          name = machineName;

          value = nixpkgs.lib.nixosSystem {
            system = machine.system or "x86_64-linux";

            specialArgs = {
              inherit machineName machine;
            };

            modules = [
              disko.nixosModules.disko
              ./hosts/inventory/configuration.nix
              ./hosts/inventory/disko.nix
              resolvedHardwareConfig
            ];
          };
        };

      generatedConfigurations =
        builtins.listToAttrs (map mkMachine machineFiles);

      manualConfigurations = {
        installer = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";

          modules = [
            ({ pkgs, modulesPath, ... }: {
              imports = [
                (modulesPath + "/installer/cd-dvd/installation-cd-minimal.nix")
              ];

              # Start SSH automatically.
              systemd.services.sshd.wantedBy = pkgs.lib.mkForce [ "multi-user.target" ];

              # Your deployment machine's PUBLIC key.
              users.users.root.openssh.authorizedKeys.keys = [
                "ssh-ed25519 AAAAC..."
              ];

              users.users.nixson = {
                isNormalUser = true;
                extraGroups = [ "wheel" ];
                openssh.authorizedKeys.keys = [
                  "ssh-ed25519 AAAAC..."
                ];
              };

              security.sudo.wheelNeedsPassword = false;

              services.qemuGuest.enable = true;

              services.openssh.settings = {
                PermitRootLogin = "prohibit-password";
                PasswordAuthentication = false;
                KbdInteractiveAuthentication = false;
              };
            })
          ];
        };
      };
    in
    {
      nixosConfigurations =
        manualConfigurations
        // generatedConfigurations;
    };
}

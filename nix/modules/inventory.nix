{ lib, pkgs, machineName, ... }:

let
  readJSON = path: builtins.fromJSON (builtins.readFile path);

  pubkeys = readJSON ../inventory/pubkeys.json;
  machine = readJSON (../inventory/machines + "/${machineName}.json");
  template = readJSON (../inventory/templates + "/${machine.template}.json");

  recursiveOverlay = base: overlay:
    lib.recursiveUpdate base overlay;

  inventory = (recursiveOverlay template machine) // {
    modules = (template.modules or [ ]) ++ (machine.modules or [ ]);
  };

  moduleDirectories = [ "." "hypervisor" "disko" "net" "disk-setup" ];

  moduleRegistry = mod:
    lib.findFirst builtins.pathExists
      (throw "Unknown inventory module: ${mod}")
      (map (directory: ./. + "/${directory}/${mod}.nix") moduleDirectories);

  inventoryModules = map moduleRegistry inventory.modules;
  inventoryPackages = map (name: builtins.getAttr name pkgs) inventory.packages;

  makeUser = _: user:
    (builtins.removeAttrs user [ "authorizedKeys" "createGroup" "shell" ])
    // lib.optionalAttrs (user ? shell && user.shell != "") {
      shell = if lib.hasPrefix "/" user.shell then user.shell
        else lib.getAttrFromPath (lib.splitString "." user.shell) pkgs;
    }
    // lib.optionalAttrs (user ? authorizedKeys) {
      openssh.authorizedKeys.keys = map (name: pubkeys.${name}) user.authorizedKeys;
    };

  users = lib.mapAttrs makeUser inventory.users;
  groups = lib.listToAttrs (lib.concatMap
    (user: lib.optional ((user.createGroup or false) && (user.group or "") != "") {
      name = user.group;
      value = { };
    })
    (lib.attrValues inventory.users));

  customValue = value:
    if builtins.isAttrs value && value ? value then
      if (value.priority or null) == "force" then lib.mkForce value.value else value.value
    else
      value;

  customConfig = lib.foldlAttrs
    (result: name: value:
      lib.recursiveUpdate result (lib.setAttrByPath (lib.splitString "." name) (customValue value)))
    { }
    (inventory.custom or { });

  directConfig = builtins.removeAttrs inventory [
    "custom"
    "extends"
    "hostname"
    "modules"
    "packages"
    "template"
    "users"
  ];
in
{
  imports = inventoryModules;

  config = lib.mkMerge [
    directConfig
    customConfig
    {
      networking.hostName = inventory.hostname or machineName;
      environment.systemPackages = inventoryPackages;
      users.users = users;
      users.groups = groups;
    }
  ];
}

{ config, lib, ... }:

let
  cfg = config.mod-wireguard;
  peerType = lib.types.submodule {
    options = {
      ip = lib.mkOption {
        type = lib.types.str;
        description = "Peer IPv4 address without a CIDR suffix.";
      };
      pubkey = lib.mkOption {
        type = lib.types.str;
        description = "Peer WireGuard public key.";
      };
    };
  };
in
{
  options.mod-wireguard = {
    enable = lib.mkEnableOption "WireGuard management network";
    interface = lib.mkOption {
      type = lib.types.str;
      default = "wg0";
      description = "WireGuard interface used for management.";
    };
    serverIPv4 = lib.mkOption {
      type = lib.types.str;
      description = "Server IPv4 address without a CIDR suffix.";
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 51820;
      description = "Public UDP port used by WireGuard.";
    };
    privateKeyFile = lib.mkOption {
      type = lib.types.path;
      default = "/var/lib/wireguard/privatekey";
      description = "Path to the WireGuard private key.";
    };
    peers = lib.mkOption {
      type = lib.types.listOf peerType;
      default = [ ];
      example = [ { ip = "10.10.1.1"; pubkey = "123456789"; } ];
    };
  };

  config = lib.mkIf cfg.enable {
    networking.wg-quick.interfaces.${cfg.interface} = {
      address = [ "${cfg.serverIPv4}/24" ];
      listenPort = cfg.port;
      privateKeyFile = cfg.privateKeyFile;
      peers = map (peer: {
        publicKey = peer.pubkey;
        allowedIPs = [ "${peer.ip}/32" ];
      }) cfg.peers;
    };
  };
}

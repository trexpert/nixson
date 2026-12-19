{ config, lib, ... }:

let
  cfg = config.mod-telegraf;
in
{
  options.mod-telegraf = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
    };

    domain = lib.mkOption {
      type = lib.types.str;
      description = "InfluxDB-compatible output URL, including scheme and port.";
      example = "https://metrics.example.org";
    };
  };

  config = lib.mkIf cfg.enable {
    services.telegraf = {
      enable = true;

      extraConfig = {
        inputs = {
          cpu = {
            percpu = false;
            totalcpu = true;
          };

          mem = { };

          disk = {
            ignore_fs = [
              "tmpfs"
              "devtmpfs"
              "overlay"
            ];
          };

          system = { };

          docker = [
            {
              endpoint = "unix:///var/run/docker.sock";
              storage_objects = [];
            }
          ];
        };

        outputs.influxdb = {
          urls = [ cfg.domain ];
          database = "victoriametrics";
          skip_database_creation = true;
        };
      };
    };

    users.users.telegraf.extraGroups = [ "docker" ];
  };
}

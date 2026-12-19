{ config, pkgs, lib, ...}:

{
    ##########################################################################
    # Journald
    ##########################################################################
    services.journald.settings.Journal = {
      Storage = "persistent";
      ForwardToSyslog = false;
      Compress = true;
      SystemMaxUse = "250M";
      RuntimeMaxUse = "100M";
      MaxRetentionSec = "14day";
    };
}
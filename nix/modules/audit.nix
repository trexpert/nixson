{ config, pkgs, lib, ...}:

{
    ##########################################################################
    # Audit framework
    ##########################################################################

    security.audit.enable = true;
    security.auditd.enable = true;

    security.audit.rules = [
      # Identity / privilege changes
      "-w /etc/passwd -p wa -k identity"
      "-w /etc/group -p wa -k identity"
      "-w /etc/shadow -p wa -k identity"
      "-w /etc/sudoers -p wa -k sudo"
      "-w /etc/ssh -p wa -k ssh"

      # Kernel/module manipulation
      "-a always,exit -F arch=b64 -S init_module,finit_module,delete_module -k kernel_modules"

      # Time manipulation
      "-a always,exit -F arch=b64 -S adjtimex,settimeofday,clock_settime -k time_change"

      # Mount operations
      "-a always,exit -F arch=b64 -S mount,umount2 -k mounts"
    ];
}
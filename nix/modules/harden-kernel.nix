{
  config,
  pkgs,
  lib,
  ...
}:

{
  ##########################################################################
  # Kernel / sysctl hardening
  ##########################################################################
  boot.kernel.sysctl = {

    ######################################################################
    # Kernel information disclosure
    ######################################################################

    "kernel.dmesg_restrict" = 1;
    "kernel.kptr_restrict" = 2;

    "kernel.perf_event_paranoid" = 3;

    ######################################################################
    # ptrace
    #
    # 2 = admin-only ptrace.
    # This prevents normal users debugging arbitrary processes.
    ######################################################################

    "kernel.yama.ptrace_scope" = 2;

    ######################################################################
    # BPF
    ######################################################################

    "kernel.unprivileged_bpf_disabled" = 1;
    "net.core.bpf_jit_harden" = 2;

    ######################################################################
    # Filesystem protections
    ######################################################################

    "fs.protected_fifos" = 2;
    "fs.protected_regular" = 2;
    "fs.protected_hardlinks" = 1;
    "fs.protected_symlinks" = 1;

    ######################################################################
    # Core dumps
    ######################################################################

    "fs.suid_dumpable" = 0;

    ######################################################################
    # Network hardening
    ######################################################################

    # Required by Docker routing/NAT.
    "net.ipv4.ip_forward" = 1;

    # Ignore ICMP redirects.
    "net.ipv4.conf.all.accept_redirects" = 0;
    "net.ipv4.conf.default.accept_redirects" = 0;

    "net.ipv4.conf.all.secure_redirects" = 0;
    "net.ipv4.conf.default.secure_redirects" = 0;

    "net.ipv4.conf.all.send_redirects" = 0;
    "net.ipv4.conf.default.send_redirects" = 0;

    # No source routing.
    "net.ipv4.conf.all.accept_source_route" = 0;
    "net.ipv4.conf.default.accept_source_route" = 0;

    # Log obviously suspicious packets.
    "net.ipv4.conf.all.log_martians" = 1;
    "net.ipv4.conf.default.log_martians" = 1;

    # SYN flood resistance.
    "net.ipv4.tcp_syncookies" = 1;

    ######################################################################
    # IPv6
    ######################################################################

    "net.ipv6.conf.all.accept_redirects" = 0;
    "net.ipv6.conf.default.accept_redirects" = 0;

    "net.ipv6.conf.all.accept_source_route" = 0;
    "net.ipv6.conf.default.accept_source_route" = 0;
  };

  ##########################################################################
  # Disable kernel subsystems/protocols not expected on this server
  ##########################################################################

  boot.blacklistedKernelModules = [
    # obscure network protocols
    "dccp"
    "sctp"
    "rds"
    "tipc"

    # uncommon network stacks
    "ax25"
    "netrom"
    "rose"

    # FireWire DMA attack surface
    "firewire-core"
    "firewire-ohci"

    # uncommon filesystems
    "cramfs"
    "freevxfs"
    "jffs2"
    "hfs"
    "hfsplus"
    "udf"
  ];
}

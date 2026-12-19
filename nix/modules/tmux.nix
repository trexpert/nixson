{ config, pkgs, ... }:

{
  programs.tmux.enable = true;
  programs.tmux.secureSocket = false;
}
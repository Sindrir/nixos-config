{ config, lib, pkgs, ... }:

let
  cfg = config.programs.studioctl;
  studioctl = pkgs.callPackage ./default.nix { };
  resources = "${studioctl}/share/studioctl";
in
{
  options.programs.studioctl.enable = lib.mkEnableOption "Altinn Studio CLI (studioctl) for local app development";

  # Replaces `studioctl self install`: link the bundled resources where studioctl looks for them.
  # data/ itself stays writable since localtest keeps its container volumes there.
  # Bump the version in default.nix to update; `studioctl self update` would fight the Nix store.
  config = lib.mkIf cfg.enable {
    home.packages = [ studioctl ];
    home.sessionVariables.STUDIOCTL_NO_UPDATE_CHECK = "1";

    xdg.configFile = {
      "altinn-studio/bin/studioctl-server".source = "${resources}/studioctl-server";
      "altinn-studio/data/infra".source = "${resources}/localtest/infra";
      "altinn-studio/agent/skills".source = "${resources}/agent/skills";
    };
  };
}

{ config, pkgs, ... }:

let
  dotfiles = "${config.home.homeDirectory}/nixos-config/home-manager/dotfiles";
in
{
  imports = [ ./claude-code.nix ];

  xdg = {
    enable = true;
    mime.enable = true;
    mimeApps.enable = true;
  };

  #targets.genericLinux.enable = true;
  #nixpkgs.allowUnfreePredicate = _: true;

  home = {
    username = "sindreo";
    homeDirectory = "/home/sindreo";
    stateVersion = "25.05";
    packages = with pkgs; [
      # CLI
      github-copilot-cli
      texliveSmall
      pandoc
      gh
      playwright
      sqlcmd
      github-mcp-server
      openssl
      youtube-tui
      yt-dlp
      mermaid-cli
      kubernetes-helm
      imagemagick
      openjpeg
      python3
      google-cloud-sdk-gce
      eza
      bat
      fastfetch
      kubectl
      kubecolor
      gitui
      lazygit
      networkmanagerapplet
      networkmanager-openconnect
      usbutils
      devbox
      pre-commit
      posting
      xclip
      fx
      ripgrep
      gnumake
      unzip
      gcc
      s3fs
      # mountpoint-s3 # Broken for now
      jq
      lsof
      sshfs
      jwt-cli
      presenterm
      steam-run
      jcode
      herdr
      herdr-desktop
      herdr-core # on PATH so the phone app can find it over SSH
      orca-ide
      distrobox
      distrobox-tui
      openconnect
      texlivePackages.pdfjam
      nodejs_24

      # Shell
      fish
      starship

      ## Shell extras
      zoxide
      yazi
      fd
      dust
      duf
      procs
      sd
      ouch
      xh
      viddy
      glow

      ## LSP
      typescript-language-server
      kotlin-lsp # JetBrains; packages/kotlin-lsp
      yaml-language-server
      nginx-language-server
      lua-language-server
      marksman # Markdowm
      nil # Nix
      nixpkgs-fmt # Nix formatting
      statix # Nix linter
      deadnix # Dead code finder
      rustup

      # GUI applications
      ## Comms
      teams-for-linux
      slack
      vesktop # Discord client with proper wayland support
      # WebGPU is still behind flags on Linux; needs the Vulkan backend.
      # Force the iGPU: canvas textures can't be shared from the NVIDIA dGPU
      # to the compositor on the iGPU (run `nvidia-offload chromium` for dGPU).
      (ungoogled-chromium.override {
        commandLineArgs = [
          "--enable-unsafe-webgpu"
          "--enable-features=Vulkan"
          "--use-webgpu-power-preference=force-low-power"
        ];
      })
      inkscape
      mongodb-compass
      vlc
      remmina
      gimp
      obs-studio
      reaper

      ## Music
      spotify
      #mixing-station

      ## General
      nordpass # Password manager
      kdePackages.okular

      ## Web
      nyxt
      vivaldi
      vivaldi-ffmpeg-codecs
      # zen # Not yet packaged for nix

      ## MISC
      gtk3
      gtk4
      webkitgtk_4_1
      xdg-desktop-portal-gtk
      quick-webapps
      omnissa-horizon-client
      #scribus

      # Programming
      ## Editors
      vim
      helix
      neovim
      zed-editor
      jetbrains-toolbox
      kiro
      vscode
      # jetbrains.idea-ultimate

      ## JDK
      # jdk

      ## API Client
      yaak

      ## Java heap tool
      visualvm

      ## DB
      mongodb-compass
      postgresql # pg_dump, pg_restore, etc.

      ## Docker
      docker
      docker-compose

      ## notes
      obsidian

      ## Sound settings
      pavucontrol
    ];

    file = {
      ".config/fish" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/fish";
        recursive = true;
      };
      ".config/helix" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/helix";
        recursive = true;
      };
      # Per item: Herdr writes its own files beside these. Forced, since the links may exist already.
      # Herdr doesn't notice edits behind a link: `touch -h` the link in ~/.config/herdr-app to reload.
      ".config/herdr-app/layouts/work.json" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/herdr-app/layouts/work.json";
        force = true;
      };
      # Herdr writes these through the link (checked: a zoom change lands in the repo copy).
      ".config/herdr-app/keys.json" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/herdr-app/keys.json";
        force = true;
      };
      ".config/herdr-app/settings.json" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/herdr-app/settings.json";
        force = true;
      };
      ".config/herdr-app/mods/claude-cache" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/herdr-app/mods/claude-cache";
        force = true;
      };
      # Chosen by work.json's root "toast": Herdr's toasts, also sent to COSMIC with notify-send.
      ".config/herdr-app/mods/toast-cosmic" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/herdr-app/mods/toast-cosmic";
        force = true;
      };
      ".config/starship.toml" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/starship/starship.toml";
      };
      ".config/nvim" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/nvim";
        recursive = true;
      };
      ".config/yazi/yazi.toml" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/yazi/yazi.toml";
      };
      ".config/yazi/plugins/jp2.yazi" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/yazi/plugins/jp2.yazi";
      };
      ".config/yazi/keymap.toml" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/yazi/keymap.toml";
      };
      ".config/yazi/plugins/piper.yazi".source = pkgs.yaziPlugins.piper;
      ".config/yazi/plugins/zoom.yazi".source = pkgs.yaziPlugins.zoom;
      ".config/hypr/hyprland.conf" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/hypr/hyprland.conf";
      };
      ".config/hypr/hyprpaper.conf" = {
        source = config.lib.file.mkOutOfStoreSymlink "${dotfiles}/config/hypr/hyprpaper.conf";
      };
      #       ".config/fish/completions/kubectl.fish".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/fish/completions/kubectl.fish;
      #       ".config/fish/conf.d/fnm.fish".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/fish/conf.d/fnm.fish;
      #       ".config/fish/conf.d/omf.fish".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/fish/conf.d/omf.fish;
      #       ".config/fish/config.fish".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/fish/config.fish;
      #       ".config/fish/fish_variables".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/fish/fish_variables;
      #       ".config/helix/config.toml".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/helix/config.toml;
      #       ".config/helix/languages.toml".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/helix/languages.toml;
      #       ".config/wezterm/wezterm.lua".source = config.lib.file.mkOutOfStoreSymlink ./dotfiles/config/wezterm/wezterm.lua;
    };
    sessionVariables = {
      BROWSER = "firefox";
    };
  };
  programs = {
    link-whisperer.enable = true;

    # ── Docker MCP Gateway ────────────────────────────────────────────────────
    # Pinned to v0.40.2 — bump packages/docker-mcp/default.nix to update.
    # Browse available servers: docker mcp catalog show docker-mcp
    docker-mcp = {
      enable = true;

      # Register the gateway as an MCP server in Claude Code (stdio transport).
      # Claude Code will start it on demand; no separate daemon needed.
      claudeEnable = true;

      servers = [
        "context7" # Up-to-date code documentation for LLMs
        "fetch" # Fetch URLs and convert to markdown
        "sequentialthinking" # Step-by-step reasoning tool
      ];
    };

    home-manager.enable = true;
    wezterm = {
      enable = true;
      extraConfig = builtins.readFile ./dotfiles/config/wezterm/wezterm.lua;
      #package = (config.lib.nixGL.wrap inputs.wezterm.packages.${pkgs.system}.default);
      #package = inputs.wezterm.packages.${pkgs.system}.default;
    };
    kitty = {
      enable = true;
      settings = {
        shell = "fish";
      };
    };
    tmux = {
      enable = true;
      clock24 = true;
      mouse = true;
      shell = "${pkgs.fish}/bin/fish";
    };
    bottom.enable = true;
    nushell = {
      enable = true;
      extraConfig = ''
        let carapace_completer = {|spans|
        carapace $spans.0 nushell ...$spans | from json
        }
        $env.config = {
         show_banner: false,
         completions: {
         case_sensitive: false # case-sensitive completions
         quick: true    # set to false to prevent auto-selecting completions
         partial: true    # set to false to prevent partial filling of the prompt
         algorithm: "fuzzy"    # prefix or fuzzy
         external: {
         # set to false to prevent nushell looking into $env.PATH to find more suggestions
             enable: true
         # set to lower can improve completion performance at the cost of omitting some options
             max_results: 100
             completer: $carapace_completer # check 'carapace_completer'
           }
         }
        }
        $env.PATH = ($env.PATH |
        split row (char esep) |
        prepend /home/myuser/.apps |
        append /usr/bin/env
        )
      '';
    };
    carapace = {
      enable = true;
      enableNushellIntegration = true;
    };
    direnv = {
      enable = true;
      nix-direnv.enable = true;
    };
    atuin = {
      enable = true;
      enableFishIntegration = false;
      settings.keys.accept_past_line_start = true;
    };
    git = {
      enable = true;
      lfs.enable = true;
      settings = {
        user.name = "Sindre Østrem";
        user.email = "sindre.ostrem@nb.no";
        core.editor = "hx";
        init.defaultBranch = "main";
        alias = {
          release = ''!f() { test -n "$1" && git checkout main && git merge --no-ff --no-edit origin/develop && git tag "$1" && git push && git push origin "$1"; }; f'';
          unreleased = ''!git checkout -q main && git pull -q && git fetch -q origin develop:develop && printf "Latest tag on main: \033[1;33m%s\033[0m\n" "$(git describe --tags --abbrev=0 origin/main)" && echo "New on develop since main:" && git --no-pager log --color=always --format="%C(auto)%h%d%Creset %s%x1f%b%x1e" origin/main..origin/develop | awk "BEGIN { RS = \"\036\"; FS = \"\037\"; w = 6 } { s = \$1; sub(/^\n/, \"\", s); if (s == \"\") next; t = \$0; ks = \"\"; while (match(t, /TT-[0-9]+/)) { x = substr(t, RSTART, RLENGTH); if (index(\" \" ks \" \", \" \" x \" \") == 0) ks = ks (ks == \"\" ? \"\" : \" \") x; t = substr(t, RSTART + RLENGTH) } b = \$2; sub(/\n+\$/, \"\", b); n++; K[n] = ks; S[n] = s; B[n] = b; if (length(ks) > w) w = length(ks) } END { p = sprintf(\"%\" (w + 6) \"s\", \"\"); for (i = 1; i <= n; i++) { l = sprintf(\"%-\" w \"s  %s\", K[i], S[i]); if (B[i] != \"\") { gsub(/\n/, \"\n\" p, B[i]); l = l \"\n\" p B[i] \"\n\" } gsub(/TT-[0-9]+/, \"\033[1;35m&\033[0m\", l); print l } }"'';
        };
      };
    };
    delta = {
      enable = true;
      enableGitIntegration = true;
      options = {
        navigate = true;
        side-by-side = true;
      };
    };
    fzf = {
      enable = true;
      # atuin owns Ctrl-R; avoid the nushell Ctrl-R conflict between the two.
      historyWidget.nushell.command = "";
    };
    tealdeer = {
      enable = true;
      settings.updates.auto_update = true;
    };
    pay-respects.enable = true;

  };

  # NOTE: there used to be a systemd.user.services.oo7-daemon unit here,
  # added 2026-06-22 to back COSMIC's XDG portal secret access. It competed
  # with services.gnome.gnome-keyring (hosts/common.nix, since 2026-03-13,
  # with PAM auto-unlock wiring and real consumers: VS Code, MongoDB
  # Compass's --password-store=gnome-libsecret) for the same D-Bus name
  # (org.freedesktop.secrets) — only one can ever hold it, gnome-keyring
  # always won, so oo7-daemon has been permanently failing
  # (Zbus(NameTaken) -> start-limit-hit) on every login/switch since June,
  # marking the user systemd session "degraded" every time. oo7-portal (the
  # actual XDG portal bridge, in modules/de/cosmic.nix) doesn't need
  # oo7-daemon specifically — it talks to whatever Secret Service is on the
  # bus, which is gnome-keyring. Removed rather than reconciled: switching
  # to oo7 as the sole backend would mean losing already-stored secrets
  # (VS Code sign-in, Compass connections) and hand-rolling PAM auto-unlock
  # (oo7-daemon --login) with no NixOS module precedent to build on.

  # Vicinae configuration (disabled: rarely used and slow to build)
  # programs.vicinae = {
  #   enable = true;
  #   systemd = {
  #     enable = true;
  #     autoStart = true;
  #   };
  # };

  xdg.desktopEntries = {
    # Custom desktop entry for MongoDB Compass for compability with keyring
    mongodb-compass = {
      name = "MongoDB Compass";
      comment = "The MongoDB GUI";
      genericName = "MongoDB Compass";
      exec = "mongodb-compass %u --password-store=\"gnome-libsecret\" --ignore-additional-command-line-flags";
      icon = "mongodb-compass";
      type = "Application";
      startupNotify = true;
      categories = [ "GNOME" "GTK" "Utility" ];
      mimeType = [ "x-scheme-handler/mongodb" "x-scheme-handler/mongodb+srv" ];
    };

    # Used with distrobox to launch nvidia-sync inside ubuntu container
    # distrobox-create --image ubuntu:25.10 -n ubuntu-25.10
    nvidia-sync = {
      name = "Nvidia Sync ";
      comment = "Nvidia Sync for connecting to Spark";
      genericName = "Spark";
      exec = "distrobox-enter --name ubuntu-25.10 -- nvidia-sync";
      icon = "nvidia-settings";
      type = "Application";
      startupNotify = true;
      categories = [ "System" "Utility" ];
      settings = {
        Keywords = "Spark;spark;nvidia;sync;";
      };
    };
  };

  #nixGL = {
  #  packages = import nixgl {inherit pkgs;};
  #  defaultWrapper = "mesa";
  #  offloadWrapper = "nvidiaPrime";
  #  installScripts = [ "mesa" "nvidiaPrime" ];
  #};
}

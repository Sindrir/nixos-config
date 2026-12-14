{ lib
, stdenv
, fetchurl
, autoPatchelfHook
, icu
, openssl
, zlib
, krb5
}:

let
  version = "0.1.0-preview.31";
  baseUrl = "https://github.com/Altinn/altinn-studio/releases/download/studioctl/v${version}";
in
stdenv.mkDerivation {
  pname = "studioctl";
  inherit version;

  # Hashes match the release's SHA256SUMS
  srcs = [
    (fetchurl {
      url = "${baseUrl}/studioctl-linux-amd64";
      hash = "sha256-riei6cXjYSmZFGU3TGbEd3GMxkhIEbIinpR2BvdFtnY=";
    })
    (fetchurl {
      url = "${baseUrl}/studioctl-resources-linux-amd64.tar.gz";
      hash = "sha256-X1lslhT2izRW4tF6928N14wSwtBlvn2hnN6s4Iwp9yc=";
    })
  ];

  sourceRoot = ".";

  unpackPhase = ''
    set -- $srcs
    cp $1 studioctl
    mkdir resources
    tar -xzf $2 -C resources
  '';

  nativeBuildInputs = [ autoPatchelfHook ];

  # studioctl itself is a static Go binary; this is for studioctl-server (self-contained .NET)
  buildInputs = [ stdenv.cc.cc.lib zlib krb5 ];

  # Tracing provider is optional and only loaded when LTTng is present
  autoPatchelfIgnoreMissingDeps = [ "liblttng-ust.so.*" ];

  # .NET dlopens ICU and OpenSSL by name from libcoreclr.so and the native shims
  appendRunpaths = [ (lib.makeLibraryPath [ icu openssl ]) ];

  installPhase = ''
    runHook preInstall
    install -D -m755 studioctl $out/bin/studioctl
    mkdir -p $out/share/studioctl
    cp -r resources/. $out/share/studioctl/
    runHook postInstall
  '';

  meta = with lib; {
    description = "Altinn Studio CLI for local app development (bundles studioctl-server and localtest resources)";
    homepage = "https://github.com/Altinn/altinn-studio/tree/main/src/cli";
    license = licenses.mit;
    platforms = [ "x86_64-linux" ];
    mainProgram = "studioctl";
  };
}

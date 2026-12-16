# One image for the whole site: the API serves the built Angular app from wwwroot, and the same
# image runs the nightly importer when started with a different command (see docker-compose.yml).

FROM node:26-alpine AS web
WORKDIR /web
COPY web/know-ball/package.json web/know-ball/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/know-ball/ ./
COPY docs/prototypes/numbers-dont-lie/ /docs/prototypes/numbers-dont-lie/
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:11.0 AS build
ARG TARGETARCH
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props ./
COPY src/ src/
# ReadyToRun compiles ahead of time, so a new container answers its first requests sooner: locally
# it cut startup from 1.8 to 1.1 seconds and the first API call from 0.76 to 0.42 seconds.
# Its native output must match Docker's target architecture on both ARM64 and x64.
RUN dotnet publish src/KnowBall.Api -c Release -a "$TARGETARCH" --self-contained false -p:PublishReadyToRun=true -o /out/api \
 && dotnet publish src/KnowBall.Importer -c Release -a "$TARGETARCH" --self-contained false -p:PublishReadyToRun=true -o /out/importer

FROM mcr.microsoft.com/dotnet/aspnet:11.0
COPY --from=build /out/api /app/api
COPY --from=build /out/importer /app/importer
COPY --from=web /web/dist/know-ball/browser /app/api/wwwroot

# Retain /data and its legacy photo files for backup and deployment compatibility.
# Behind a reverse proxy, set ForwardedHeaders__KnownNetworks__0 to the network it connects from
# (deploy/docker-compose.yml does), so rate limits see each visitor's own address.
ENV ASPNETCORE_URLS=http://+:8080
# Npgsql loads the Kerberos library when it opens a connection; without it every start logs
# "Cannot load library libgssapi_krb5.so.2". We never use Kerberos, but the noise hides real errors.
# The upgrade takes Ubuntu security fixes published since Microsoft last rebuilt the base image, so the
# image scan does not fail on an OS package advisory that already has a fix.
# The Ubuntu base ships Pebble, Canonical's service manager, as a loose Go binary outside any package,
# so the upgrade cannot patch it and its Go advisories fail the image scan. Nothing here runs it
# (the entrypoint is dotnet), so it is removed.
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends libgssapi-krb5-2 \
 && rm -rf /var/lib/apt/lists/* \
 && rm -f /usr/bin/pebble
# Run as the image's non-root "app" user. It must own /data before VOLUME, so that a fresh volume
# copies that ownership. Active games no longer upload photos.
RUN mkdir -p /data/photos && chown -R "$APP_UID:$APP_UID" /data
USER $APP_UID
VOLUME /data
EXPOSE 8080

WORKDIR /app/api
ENTRYPOINT ["dotnet", "KnowBall.Api.dll"]

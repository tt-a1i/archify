# Reproducible 5-tool diagram benchmark environment:
# Archify (Node 22), Mermaid CLI (mmdc), D2, Graphviz (dot), and PlantUML.
FROM node:22.14.0-bookworm-slim

ARG D2_VERSION=0.6.9
ARG MERMAID_CLI_VERSION=11.4.2
ARG PLANTUML_VERSION=1.2025.0

ENV DEBIAN_FRONTEND=noninteractive \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    MERMAID_PUPPETEER_CONFIG=/etc/archify-bench/puppeteer.json

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      chromium \
      curl \
      fonts-dejavu-core \
      fonts-liberation \
      fonts-noto-core \
      graphviz \
      openjdk-17-jre-headless \
      tar \
    && rm -rf /var/lib/apt/lists/*

# Install pinned D2 release binary.
RUN ARCH="$(dpkg --print-architecture)" \
    && case "${ARCH}" in \
         amd64) D2_ARCH="amd64" ;; \
         arm64) D2_ARCH="arm64" ;; \
         *) echo "Unsupported architecture: ${ARCH}" && exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/terrastruct/d2/releases/download/v${D2_VERSION}/d2-v${D2_VERSION}-linux-${D2_ARCH}.tar.gz" \
       -o /tmp/d2.tar.gz \
    && tar -xzf /tmp/d2.tar.gz -C /tmp \
    && install -m 0755 "/tmp/d2-v${D2_VERSION}/bin/d2" /usr/local/bin/d2 \
    && rm -rf /tmp/d2.tar.gz "/tmp/d2-v${D2_VERSION}"

# Install pinned PlantUML jar with wrapper script.
RUN mkdir -p /opt/plantuml \
    && curl -fsSL "https://github.com/plantuml/plantuml/releases/download/v${PLANTUML_VERSION}/plantuml-${PLANTUML_VERSION}.jar" \
       -o /opt/plantuml/plantuml.jar \
    && printf '#!/usr/bin/env bash\nexec java -Djava.awt.headless=true -jar /opt/plantuml/plantuml.jar "$@"\n' \
       > /usr/local/bin/plantuml \
    && chmod 0755 /usr/local/bin/plantuml

# Install pinned Mermaid CLI using system Chromium.
RUN npm install -g "@mermaid-js/mermaid-cli@${MERMAID_CLI_VERSION}" \
    && mkdir -p /etc/archify-bench \
    && printf '{"args":["--no-sandbox","--disable-setuid-sandbox"]}\n' > /etc/archify-bench/puppeteer.json

WORKDIR /workspace
COPY . /workspace

# Install workspace JS dependencies only if Archify requires them (none needed for core CLI).
ENTRYPOINT ["node", "benchmarks/cross-tool/run-benchmark.mjs"]
CMD ["--tools", "all", "--out", "/out"]

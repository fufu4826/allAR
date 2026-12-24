FROM mariadb:12.3
# Security updates published since the base image was built, then the two tools the scripts use.
# This container runs as root on purpose: it hands restored uploads to the web user (uid 10001)
# and writes to the host's backups folder, which Docker creates as root. It opens no ports.
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends unzip tzdata \
    && rm -rf /var/lib/apt/lists/*
COPY backup.sh restore.sh /usr/local/bin/
ENTRYPOINT ["sh", "/usr/local/bin/backup.sh"]

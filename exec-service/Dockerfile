FROM node:20-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       build-essential \
       python3 \
       default-jdk-headless \
    && rm -rf /var/lib/apt/lists/*

# Student programs run as this unprivileged user (see runner.js), so they
# can't kill or modify the service process, which stays root to be able to
# switch to it.
RUN groupadd --gid 10001 sandbox \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin sandbox

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY . .

ENV NODE_ENV=production
ENV SANDBOX_UID=10001
ENV SANDBOX_GID=10001
EXPOSE 3001
CMD ["node", "index.js"]

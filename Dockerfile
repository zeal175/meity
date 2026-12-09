# AthleteVision web (Next.js static export) for local review / CI smoke builds.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
WORKDIR /app
COPY . .
# Demo credentials for reviewer builds only — override at build time in real deployments.
ARG NEXT_PUBLIC_DEMO_COACH_PASSWORD=Coach@123
ARG NEXT_PUBLIC_DEMO_ATHLETE_PASSWORD=Athlete@123
ENV NEXT_PUBLIC_DEMO_COACH_PASSWORD=$NEXT_PUBLIC_DEMO_COACH_PASSWORD \
    NEXT_PUBLIC_DEMO_ATHLETE_PASSWORD=$NEXT_PUBLIC_DEMO_ATHLETE_PASSWORD \
    NEXT_PUBLIC_DEMO_COACH_EMAIL=coach@athletevision.demo \
    NEXT_PUBLIC_DEMO_ATHLETE_EMAIL=athlete@athletevision.demo
RUN npm run build:web

FROM nginx:1.27-alpine AS runtime
COPY --from=build /app/out /usr/share/nginx/html
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
CMD ["nginx", "-g", "daemon off;"]

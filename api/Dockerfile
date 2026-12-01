FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /server .
FROM alpine:3.23
RUN adduser -D restaurant
USER restaurant
COPY --from=build /server /usr/local/bin/server
EXPOSE 8080
CMD ["server"]

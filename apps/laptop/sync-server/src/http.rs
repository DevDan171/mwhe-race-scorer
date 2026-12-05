use std::net::SocketAddr;

use axum::extract::{Path, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::Value;
use tokio::net::TcpListener;

use crate::hub::{now_iso, HttpReply};
use crate::SharedHub;

pub fn router(hub: SharedHub) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/sync/discover", get(discover))
        .route("/sync/pair-request", post(pair_request))
        .route("/sync/pair-request/{id}", get(pair_request_status))
        .route("/sync/pair", post(pair))
        .route("/sync/punches", post(punches))
        .route("/sync/roster", get(roster))
        .route("/sync/station-update", get(station_update))
        .route("/sync/station-apk", get(station_apk))
        .layer(middleware::from_fn(cors))
        .with_state(hub)
}

pub async fn listen(hub: SharedHub, port: u16) -> std::io::Result<SocketAddr> {
    let listener = TcpListener::bind(("0.0.0.0", port)).await?;
    let address = listener.local_addr()?;
    let app = router(hub.clone());
    tokio::spawn(async move {
        axum::serve(listener, app).await.ok();
    });
    let discovery = hub.clone();
    tokio::spawn(async move {
        let Ok(socket) = tokio::net::UdpSocket::bind("0.0.0.0:0").await else {
            return;
        };
        let _ = socket.set_broadcast(true);
        loop {
            let name = {
                let guard = discovery.read().await;
                guard
                    .discovery_races
                    .get(0)
                    .and_then(|race| race.get("eventName"))
                    .and_then(|value| value.as_str())
                    .unwrap_or("MWHE")
                    .to_string()
            };
            let packet = discovery_beacon(&name, port);
            let _ = socket
                .send_to(packet.to_string().as_bytes(), "255.255.255.255:8789")
                .await;
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
    });
    Ok(address)
}

pub fn discovery_beacon(name: &str, port: u16) -> serde_json::Value {
    serde_json::json!({
        "type": "mwhe-hub",
        "port": port,
        "name": name,
    })
}

async fn health(State(hub): State<SharedHub>) -> Response {
    let reply = hub
        .write()
        .await
        .handle("GET", "/health", None, None, &now_iso());
    reply_response(reply)
}

async fn discover(State(hub): State<SharedHub>) -> Response {
    let reply = hub
        .write()
        .await
        .handle("GET", "/sync/discover", None, None, &now_iso());
    reply_response(reply)
}

async fn pair_request(State(hub): State<SharedHub>, body: Option<Json<Value>>) -> Response {
    let mut hub = hub.write().await;
    let reply = hub.handle(
        "POST",
        "/sync/pair-request",
        None,
        body.map(|Json(value)| value),
        &now_iso(),
    );
    reply_response(reply)
}

async fn pair_request_status(State(hub): State<SharedHub>, Path(id): Path<String>) -> Response {
    let mut hub = hub.write().await;
    let reply = hub.handle(
        "GET",
        &format!("/sync/pair-request/{id}"),
        None,
        None,
        &now_iso(),
    );
    reply_response(reply)
}

async fn pair(
    State(hub): State<SharedHub>,
    headers: HeaderMap,
    body: Option<Json<Value>>,
) -> Response {
    let mut hub = hub.write().await;
    let reply = hub.handle(
        "POST",
        "/sync/pair",
        authorization(&headers),
        body.map(|Json(value)| value),
        &now_iso(),
    );
    reply_response(reply)
}

async fn punches(
    State(hub): State<SharedHub>,
    headers: HeaderMap,
    body: Option<Json<Value>>,
) -> Response {
    let mut hub = hub.write().await;
    let reply = hub.handle(
        "POST",
        "/sync/punches",
        authorization(&headers),
        body.map(|Json(value)| value),
        &now_iso(),
    );
    reply_response(reply)
}

async fn roster(State(hub): State<SharedHub>, headers: HeaderMap, request: Request) -> Response {
    let mut hub = hub.write().await;
    let reply = hub.handle(
        "GET",
        &request.uri().to_string(),
        authorization(&headers),
        None,
        &now_iso(),
    );
    reply_response(reply)
}

async fn station_update(State(hub): State<SharedHub>) -> Response {
    let guard = hub.read().await;
    match guard.station_update_manifest() {
        Some(body) => (StatusCode::OK, Json(body)).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "message": "No station update is cached." })),
        )
            .into_response(),
    }
}

async fn station_apk(State(hub): State<SharedHub>) -> Response {
    let bytes = hub.read().await.station_update_apk();
    match bytes {
        Some(apk) => (
            StatusCode::OK,
            [(
                header::CONTENT_TYPE,
                "application/vnd.android.package-archive",
            )],
            apk,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

fn authorization(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
}

fn reply_response(reply: HttpReply) -> Response {
    let status = StatusCode::from_u16(reply.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    (status, Json(reply.body)).into_response()
}

async fn cors(request: Request, next: Next) -> Response {
    if request.method() == Method::OPTIONS {
        let mut response = StatusCode::NO_CONTENT.into_response();
        apply_cors(response.headers_mut());
        return response;
    }
    let mut response = next.run(request).await;
    apply_cors(response.headers_mut());
    response
}

fn apply_cors(headers: &mut HeaderMap) {
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("authorization, content-type"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hub::Hub;
    use crate::share;
    use axum::body::Body;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    #[tokio::test]
    async fn health_reports_the_hub_version() {
        let app = router(share(Hub::new("0.3.0")));
        let response = app
            .oneshot(
                axum::http::Request::builder()
                    .uri("/health")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["version"], "0.3.0");
        assert_eq!(body["ok"], true);
    }

    #[test]
    fn discovery_beacon_is_what_the_phone_listens_for() {
        let packet = discovery_beacon("Gnaw Bone", 8788);
        assert_eq!(packet["type"], "mwhe-hub");
        assert_eq!(packet["port"], 8788);
        assert_eq!(packet["name"], "Gnaw Bone");
    }

    async fn call(
        app: Router,
        request: axum::http::Request<Body>,
    ) -> (StatusCode, serde_json::Value) {
        let response = app.oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let body = if bytes.is_empty() {
            serde_json::Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null)
        };
        (status, body)
    }

    fn ask_body() -> serde_json::Value {
        serde_json::json!({
            "deviceId": "00000000-0000-4000-8000-0000000000d1",
            "deviceName": "Pixel",
            "hubUrl": "http://192.168.4.20:8788",
            "eventId": "evt-1",
            "eventName": "Gnaw Bone",
            "raceId": "race-1",
            "raceName": "Championship",
            "checkId": "cp1",
            "checkName": "CP1",
            "role": "check"
        })
    }

    #[tokio::test]
    async fn discover_pair_request_approve_and_pair_use_the_router() {
        let hub = share(Hub::new("0.5.0"));
        hub.write().await.set_discovery(serde_json::json!([
            { "eventName": "Gnaw Bone", "raceName": "Championship" }
        ]));
        let app = router(hub.clone());

        let (status, body) = call(
            app.clone(),
            axum::http::Request::builder()
                .uri("/sync/discover")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["type"], "hub_discover");
        assert_eq!(body["races"][0]["eventName"], "Gnaw Bone");

        let (status, created) = call(
            app.clone(),
            axum::http::Request::builder()
                .method("POST")
                .uri("/sync/pair-request")
                .header("content-type", "application/json")
                .body(Body::from(ask_body().to_string()))
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let request_id = created["requestId"].as_str().unwrap().to_string();

        let (status, pending) = call(
            app.clone(),
            axum::http::Request::builder()
                .uri(format!("/sync/pair-request/{request_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert_eq!(pending["status"], "pending");

        let approved = hub.write().await.approve_request(&request_id, &now_iso());
        assert_eq!(approved.status, 200);

        let (status, polled) = call(
            app.clone(),
            axum::http::Request::builder()
                .uri(format!("/sync/pair-request/{request_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(polled["status"], "approved");
        let secret = polled["pairing"]["pairingSecret"].as_str().unwrap();

        let hello = serde_json::json!({
            "schemaVersion": 1,
            "type": "station_hello",
            "deviceId": "00000000-0000-4000-8000-0000000000d1",
            "eventId": "evt-1",
            "raceId": "race-1",
            "checkId": "cp1",
            "appVersion": "0.5.0",
            "deviceNow": now_iso(),
            "rosterVersion": 0
        });
        let (status, paired) = call(
            app.clone(),
            axum::http::Request::builder()
                .method("POST")
                .uri("/sync/pair")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {secret}"))
                .body(Body::from(hello.to_string()))
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{paired}");
        assert_eq!(paired["type"], "station_hello_ack");

        let denied_body = serde_json::json!({
            "deviceId": "00000000-0000-4000-8000-0000000000d2",
            "deviceName": "Other",
            "hubUrl": "http://192.168.4.20:8788",
            "eventId": "evt-1",
            "eventName": "Gnaw Bone",
            "raceId": "race-1",
            "raceName": "Championship",
            "checkId": "cp2",
            "checkName": "CP2",
            "role": "check"
        });
        let (status, second) = call(
            app.clone(),
            axum::http::Request::builder()
                .method("POST")
                .uri("/sync/pair-request")
                .header("content-type", "application/json")
                .body(Body::from(denied_body.to_string()))
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let denied_id = second["requestId"].as_str().unwrap().to_string();
        assert_eq!(
            hub.write()
                .await
                .deny_request(&denied_id, &now_iso())
                .status,
            200
        );
        let (status, denied) = call(
            app,
            axum::http::Request::builder()
                .uri(format!("/sync/pair-request/{denied_id}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(denied["message"], "The laptop denied this phone.");
    }

    #[tokio::test]
    async fn code_pairing_a_start_phone_includes_the_row_plan() {
        let hub = share(Hub::new("0.5.0"));
        hub.write()
            .await
            .set_pairing_code("654321", "2099-01-01T00:00:00.000Z")
            .unwrap();
        hub.write().await.set_discovery(serde_json::json!([{
            "eventId": "evt-1",
            "eventName": "Gnaw Bone",
            "raceId": "race-1",
            "raceName": "Championship",
            "stations": [{ "checkId": "start", "checkName": "Start", "role": "start" }],
            "startRows": [{
                "order": 1,
                "label": "Pro",
                "classes": ["Pro"],
                "riderNumbers": [7, 1],
                "startedAt": "2026-06-14T15:00:00.000Z"
            }]
        }]));
        let app = router(hub);
        let body = serde_json::json!({
            "deviceId": "00000000-0000-4000-8000-0000000000d1",
            "deviceName": "Pixel",
            "hubUrl": "http://192.168.4.20:8788",
            "eventId": "evt-1",
            "eventName": "Gnaw Bone",
            "raceId": "race-1",
            "raceName": "Championship",
            "checkId": "start",
            "checkName": "Start",
            "role": "start",
            "code": "654321"
        });
        let (status, paired) = call(
            app,
            axum::http::Request::builder()
                .method("POST")
                .uri("/sync/pair-request")
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{paired}");
        assert_eq!(paired["pairing"]["startRows"][0]["order"], 1);
        assert_eq!(
            paired["pairing"]["startRows"][0]["riderNumbers"],
            serde_json::json!([7, 1])
        );
        assert_eq!(paired["pairing"]["role"], "start");
    }

    #[tokio::test]
    async fn discover_allows_the_phone_cors_preflight() {
        let app = router(share(Hub::new("0.5.0")));
        let response = app
            .oneshot(
                axum::http::Request::builder()
                    .method("OPTIONS")
                    .uri("/sync/discover")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            response
                .headers()
                .get("access-control-allow-origin")
                .unwrap(),
            "*"
        );
    }
}

# Relay QA Checklist

## Installation & basic operations

Baseline đã nghiệm thu ngày 2026-12-04; checklist này dùng lại cho các release sau, không tự động đánh dấu PASS. Xem [production guide](../../server/relay/docs/relay_production_guide.md) và [deployment tests](../tests/relay_deployment.md).

- [ ] Standalone package đúng allowlist, không chứa runtime data hoặc secrets.
- [ ] Fresh setup, preflight, marker và metadata đúng chuẩn; application chạy UID/GID `20002:20002`.
- [ ] PostgreSQL healthy, migration history phù hợp release, giữ named volume và không publish host port.
- [ ] Local health/readiness và Admin login thành công; kiểm tra HTTPS nếu có reverse proxy.
- [ ] Stop/start giữ dữ liệu; reset/recover dùng Docker utility và interactive input.
- [ ] Backup có checksum, restore drill không ghi đè database live.
- [ ] Update có pre-update dump và giữ cấu hình, credentials, database; staging được dọn dẹp.
- [ ] Legacy/pending state bị chặn; Registry và services khác không bị tác động.
- [ ] Fresh install có Registry integration disabled; không yêu cầu Relay xuất hiện trong Registry để nghiệm thu installation.

Live fresh SSH deployment đã PASS; ordinary live SSH update vẫn chưa nghiệm thu. Long-running backup retention, monitoring, full disaster recovery và network protocols nằm ngoài acceptance đã hoàn tất.

## Relay
- [ ] Đồng bộ relay khi chưa chọn group → không pull/push, hiển thị lý do rõ ràng.
- [ ] Relay down rồi lên lại → retry/backoff đúng, không spam.
- [ ] Relay trả 500/timeout → app giữ state, không xoá cursor sai.
- [ ] Event signature sai → bị reject, UI không crash.
- [ ] Payload quá lớn → bị reject, báo lỗi rõ.
- [ ] Relay trả schema sai → client drop, không crash.
- [ ] Multiple relays → push/pull song song không bị double-write.
- [ ] Relay: push ok nhưng pull fail → status/log phản ánh “partial success”.
- [ ] Relay: giới hạn concurrent sync → không spike CPU/network khi nhiều relay.
- [ ] Relay: không log payload/body/gid trong server logs (redaction hoạt động).
- [ ] Relay: audit log chỉ chứa metadata (action/counts/ip), không chứa nội dung sự kiện.
- [ ] Relay: backup DB không công khai; quyền truy cập hạn chế.
- [ ] Relay: admin UI chỉ qua HTTPS; session cookie có Secure khi HTTPS.
- [ ] Relay: request signature bật cho ingest/fetch (nếu cấu hình yêu cầu).

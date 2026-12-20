"""Collect bounded, anonymous Nginx response metrics over a local datagram socket."""

import os
from pathlib import Path
import re
import socket

from prometheus_client import Counter, Gauge, Histogram, start_http_server


SYSTEMS = {
    b"tracker": "Task Tracker", b"planning": "Planning", b"qa": "QA",
    b"reference": "Reference Manager", b"reports": "Reports", b"sso": "Keycloak",
}
# Nginx prepends its syslog header. Never use free-form input as a metric label.
RECORD = re.compile(rb"arch_http ([a-z]+) ([1-5][0-9]{2}) ([0-9]{1,9}\.[0-9]{3})$")
REQUESTS = Counter("arch_http_requests", "Completed Nginx requests", ["system", "scheme", "code"])
DURATION = Histogram(
    "arch_http_request_duration_seconds", "Nginx request time, including client transfer",
    ["system", "scheme"], buckets=(.005, .01, .025, .05, .1, .25, .5, 1, 2.5, 5, 10, 30, 60),
)
REJECTED = Counter("arch_http_rejected_records", "Unrecognised gateway records", ["scheme"])
LAST = Gauge("arch_http_last_response_timestamp_seconds", "Last observed response", ["scheme"])


def receive(channel):
    match = RECORD.search(channel.recv(512))
    if not match or match[1] not in SYSTEMS:
        REJECTED.labels("http").inc()
        return
    system = SYSTEMS[match[1]]
    REQUESTS.labels(system, "http", match[2].decode("ascii")).inc()
    DURATION.labels(system, "http").observe(float(match[3]))
    LAST.labels("http").set_to_current_time()


def main():
    path = Path("/sockets/responses.sock")
    if path.is_socket():
        path.unlink()
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as channel:
        channel.bind(str(path))
        os.chmod(path, 0o660)
        start_http_server(9101)
        while True:
            receive(channel)


if __name__ == "__main__":
    main()

"""Application errors mapped to HTTP responses without database details."""


class AuthFailed(Exception):
    """Login failed. The client always receives the same message."""


class NotFound(Exception):
    def __init__(self, detail: str = "Not found.") -> None:
        self.detail = detail


class Forbidden(Exception):
    def __init__(self, detail: str = "You do not have access to this action.") -> None:
        self.detail = detail


class Conflict(Exception):
    def __init__(self, detail: str) -> None:
        self.detail = detail


class InvalidRequest(Exception):
    def __init__(self, detail: str) -> None:
        self.detail = detail


class UnsafeRoleError(Exception):
    def __init__(self, role: str) -> None:
        super().__init__(role)
        self.role = role

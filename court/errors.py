"""Errors whose message can be shown to the room."""


class CourtError(Exception):
    """Something went wrong. `status` is the HTTP status the API answers with."""

    status = 500


class BadRequest(CourtError):
    status = 400


class NotFound(CourtError):
    status = 404


class Conflict(CourtError):
    status = 409


class MemoryUnavailable(CourtError):
    status = 503


class ModelUnavailable(CourtError):
    status = 503

"""Request and response shapes. FastAPI uses these to validate input and build /docs."""
from pydantic import BaseModel, Field


class SongIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    artist: str = Field(default="Unknown artist", max_length=200)
    album: str = Field(default="Unknown album", max_length=200)
    genre: str = Field(default="Unknown", max_length=100)
    duration: int = Field(default=0, ge=0, le=86400)  # seconds


class SongPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    artist: str | None = Field(default=None, max_length=200)
    album: str | None = Field(default=None, max_length=200)
    genre: str | None = Field(default=None, max_length=100)


class Song(SongIn):
    id: int
    audio_url: str | None = None  # where the browser streams the audio from
    storage: str = "local"  # local or b2 (cloud)
    cover_url: str | None = None  # album / movie picture


class PlaylistIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class Playlist(PlaylistIn):
    id: int
    song_ids: list[int] = []


class PlaylistDetail(Playlist):
    songs: list[Song] = []

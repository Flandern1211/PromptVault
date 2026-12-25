# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Durable, minute-resolution endpoint counters."""

from sqlalchemy import BigInteger, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from src.db.base import Base


class EndpointMinute(Base):
    __tablename__ = "endpoint_minutes"

    minute: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    method: Mapped[str] = mapped_column(String(16), primary_key=True)
    route: Mapped[str] = mapped_column(String(512), primary_key=True)
    total: Mapped[int] = mapped_column(BigInteger)
    client_errors: Mapped[int] = mapped_column(BigInteger)
    server_errors: Mapped[int] = mapped_column(BigInteger)


class EndpointHistogram(Base):
    __tablename__ = "endpoint_histograms"

    minute: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    method: Mapped[str] = mapped_column(String(16), primary_key=True)
    route: Mapped[str] = mapped_column(String(512), primary_key=True)
    bucket: Mapped[int] = mapped_column(Integer, primary_key=True)
    count: Mapped[int] = mapped_column(BigInteger)


class EndpointCollection(Base):
    __tablename__ = "endpoint_collection"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    activation: Mapped[int] = mapped_column(BigInteger)
    gap: Mapped[int | None] = mapped_column(BigInteger)

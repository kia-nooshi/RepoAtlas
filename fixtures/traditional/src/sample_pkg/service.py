from . import helper
from .types import Record
from .absent import Nobody

def load() -> Record:
    return helper.build()

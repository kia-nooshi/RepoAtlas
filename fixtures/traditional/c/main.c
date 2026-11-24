#include "local.h"
#include <configured.h>
#include <stdio.h>
#include "unknown.h"
#define HEADER "dynamic.h"
#include HEADER

int main(void) { return LOCAL_VALUE + CONFIGURED_VALUE; }

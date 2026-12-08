#ifndef MAXHEAP_H
#define MAXHEAP_H

#include <stdbool.h>

#define ALERT_ID_LEN 64
#define ALERT_STR_LEN 128

typedef struct AlertItem {
    char id[ALERT_ID_LEN];
    int severity;        /* 4=CRITICAL, 3=HIGH, 2=MEDIUM, 1=LOW */
    int affected_count;  /* higher affected_count prioritized first on severity tie */
    int tick;            /* older (smaller tick) prioritized first on tie */
    int seq;             /* deterministic tie-breaker for same tick */
    char root_cause[ALERT_STR_LEN];
    char message[ALERT_STR_LEN];
} AlertItem;

typedef struct AlertMaxHeap {
    AlertItem* data;
    int size;
    int capacity;
} AlertMaxHeap;

AlertMaxHeap* maxheap_create(int capacity);
void maxheap_free(AlertMaxHeap* h);
bool maxheap_push(AlertMaxHeap* h, const AlertItem* item);
bool maxheap_pop(AlertMaxHeap* h, AlertItem* out_item);
bool maxheap_peek(const AlertMaxHeap* h, AlertItem* out_item);
int maxheap_compare(const AlertItem* a, const AlertItem* b);

#endif

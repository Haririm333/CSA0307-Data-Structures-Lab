#include "hashtable.h"
#include <stdlib.h>
#include <string.h>

unsigned int ht_hash(const char* key, int bucket_count) {
    if (!key || bucket_count <= 0) return 0;
    /* FNV-1a 32-bit hash */
    unsigned int hash = 2166136261u;
    for (const unsigned char* p = (const unsigned char*)key; *p; p++) {
        hash ^= *p;
        hash *= 16777619u;
    }
    return hash % (unsigned int)bucket_count;
}

HashTable* ht_create(int bucket_count) {
    if (bucket_count < 1) bucket_count = 16;
    HashTable* ht = (HashTable*)malloc(sizeof(HashTable));
    if (!ht) return NULL;
    ht->bucket_count = bucket_count;
    ht->size = 0;
    ht->collisions = 0;
    ht->buckets = (HashEntry**)calloc((size_t)bucket_count, sizeof(HashEntry*));
    if (!ht->buckets) {
        free(ht);
        return NULL;
    }
    return ht;
}

void ht_free(HashTable* ht) {
    if (!ht) return;
    for (int i = 0; i < ht->bucket_count; i++) {
        HashEntry* curr = ht->buckets[i];
        while (curr) {
            HashEntry* next = curr->next;
            free(curr);
            curr = next;
        }
    }
    free(ht->buckets);
    free(ht);
}

bool ht_insert(HashTable* ht, const char* key, int value) {
    if (!ht || !key || key[0] == '\0') return false;
    unsigned int idx = ht_hash(key, ht->bucket_count);

    HashEntry* curr = ht->buckets[idx];
    while (curr) {
        if (strcmp(curr->key, key) == 0) {
            curr->value = value;
            return true;
        }
        curr = curr->next;
    }

    HashEntry* entry = (HashEntry*)malloc(sizeof(HashEntry));
    if (!entry) return false;
    strncpy(entry->key, key, HT_KEY_MAX - 1);
    entry->key[HT_KEY_MAX - 1] = '\0';
    entry->value = value;

    if (ht->buckets[idx] != NULL) {
        ht->collisions++;
    }
    entry->next = ht->buckets[idx];
    ht->buckets[idx] = entry;
    ht->size++;
    return true;
}

int ht_lookup(const HashTable* ht, const char* key, int* out_bucket, int* out_steps) {
    if (!ht || !key) {
        if (out_bucket) *out_bucket = -1;
        if (out_steps) *out_steps = 0;
        return -1;
    }
    unsigned int idx = ht_hash(key, ht->bucket_count);
    if (out_bucket) *out_bucket = (int)idx;

    int steps = 0;
    HashEntry* curr = ht->buckets[idx];
    while (curr) {
        steps++;
        if (strcmp(curr->key, key) == 0) {
            if (out_steps) *out_steps = steps;
            return curr->value;
        }
        curr = curr->next;
    }
    if (out_steps) *out_steps = steps;
    return -1;
}

bool ht_remove(HashTable* ht, const char* key) {
    if (!ht || !key) return false;
    unsigned int idx = ht_hash(key, ht->bucket_count);

    HashEntry** curr = &ht->buckets[idx];
    while (*curr) {
        if (strcmp((*curr)->key, key) == 0) {
            HashEntry* tmp = *curr;
            *curr = (*curr)->next;
            free(tmp);
            ht->size--;
            return true;
        }
        curr = &(*curr)->next;
    }
    return false;
}

int ht_max_chain_len(const HashTable* ht) {
    if (!ht) return 0;
    int max_len = 0;
    for (int i = 0; i < ht->bucket_count; i++) {
        int len = 0;
        HashEntry* curr = ht->buckets[i];
        while (curr) {
            len++;
            curr = curr->next;
        }
        if (len > max_len) max_len = len;
    }
    return max_len;
}
